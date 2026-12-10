"""Build a user-selected local source project. Never used by the update client."""
import hashlib
import json
import os
import subprocess
import zipfile
from pathlib import Path

EXCLUDED = {".git", ".browser-cache", "node_modules", "release", "artifacts", "dist", "dist-electron", "__pycache__", ".pytest_cache"}


def source_digest(root):
    digest = hashlib.sha256()
    def visit(folder):
        for candidate in sorted(folder.iterdir()):
            if candidate.name in EXCLUDED or candidate.name.startswith(".env") or candidate.suffix.lower() in (".pem", ".pfx", ".key", ".pyc", ".log"):
                continue
            if candidate.is_symlink() or candidate.is_junction():
                raise ValueError("Lien dans le code source : " + str(candidate))
            if candidate.is_dir():
                visit(candidate)
            elif candidate.is_file():
                digest.update(str(candidate.relative_to(root)).replace("\\", "/").encode("utf-8") + b"\0")
                with candidate.open("rb") as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                        digest.update(chunk)
                digest.update(b"\0")
    visit(root)
    return digest.hexdigest()


def build_project(folder, output):
    root = Path(folder).resolve(strict=True)
    config = json.loads((root / "dragon-release-project.json").read_text(encoding="utf-8"))
    if config.get("format") != 1 or config.get("product") != "le-dragon-google-hub" or config.get("builder") not in ("npm-build", "commands"):
        raise ValueError("Projet de release non pris en charge.")
    bundle = (root / config["bundleDirectory"]).resolve()
    if not bundle.is_relative_to(root) or bundle == root:
        raise ValueError("Le dossier de distribution doit être dans le projet.")
    out = Path(output).resolve()
    if out.is_relative_to(bundle):
        raise ValueError("Choisissez une destination hors du dossier à empaqueter.")
    log = ""
    source_hash = source_digest(root)
    checks = []
    if config["builder"] in ("npm-build", "commands"):
        # Explicit operator action on local source. No command supplied by a downloaded update.
        # npm.cmd is a batch file: use cmd with a fixed command and cwd, never interpolate paths.
        env = dict(os.environ)
        env.pop("NODE_OPTIONS", None)
        steps = [("compile", [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/s", "/c", "npm.cmd run build"]), ("project-tests", [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/s", "/c", "npm.cmd test"]), ("project-flows", [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/s", "/c", "npm.cmd run release:verify"])]
        if config["builder"] == "commands":
            steps = []
            for step in config.get("steps", []):
                argv = step.get("argv")
                if not isinstance(step.get("id"), str) or not isinstance(argv, list) or not argv or not all(isinstance(arg, str) and "\0" not in arg for arg in argv):
                    raise ValueError("Commande de compilation invalide.")
                steps.append((step["id"], argv))
            if not any(label == "compile" for label, _ in steps):
                raise ValueError("Le projet doit définir une étape compile.")
        for label, command in steps:
            completed = subprocess.run(command, cwd=root, capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=1800)
            log = (log + completed.stdout + completed.stderr)[-60000:]
            if completed.returncode:
                raise ValueError("Contrôle de release échoué (" + label + ") :\n" + log)
            checks.append({"id": label, "passed": True})
    else:
        raise ValueError("Configuration de compilation invalide.")
    if source_digest(root) != source_hash:
        raise ValueError("Le code source a changé pendant la vérification. Relancez la préparation.")
    if not bundle.is_dir():
        raise ValueError("Le dossier compilé est absent.")
    entry = (bundle / config["entryExecutable"]).resolve()
    if not entry.is_relative_to(bundle) or not entry.is_file() or entry.suffix.lower() != ".exe":
        raise ValueError("Exécutable Windows absent du paquet.")
    # First inventory everything. Reject links and secret-like files instead of publishing them.
    files = []
    for candidate in sorted(bundle.rglob("*")):
        if candidate.is_symlink() or candidate.is_junction():
            raise ValueError("Lien ou jonction interdit dans une distribution : " + str(candidate))
        if not candidate.is_file():
            continue
        relative = candidate.relative_to(bundle)
        if any(part.lower() in (".git", "profile", "user data", "userdata", "signing", "node_modules") for part in relative.parts) or candidate.name.lower().startswith(".env") or candidate.suffix.lower() in (".pem", ".key", ".pfx", ".p12"):
            raise ValueError("Donnée privée ou inutile interdite dans le paquet : " + str(relative))
        files.append((candidate, relative))
    if not files:
        raise ValueError("Distribution vide.")
    out.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for candidate, relative in files:
            archive.write(candidate, str(relative).replace("\\", "/"))
    digest = hashlib.sha256()
    with out.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    report = {"format": 1, "product": "le-dragon-google-hub", "passed": True, "sourceDirectory": str(root), "sourceSha256": source_hash, "packageSha256": digest.hexdigest(), "packageBytes": out.stat().st_size, "checks": checks + [{"id": "distribution-inventory", "passed": True}], "files": len(files)}
    report_file = out.with_suffix(".verification.json")
    report_file.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return {"packageFile": str(out), "reportFile": str(report_file), "files": len(files), "bytes": out.stat().st_size, "log": log}
