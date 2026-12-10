"""Le Dragon Studio: a local authoring program, separate from the browsing profile."""
import copy
import json
import os
import subprocess
import sys
import uuid
from pathlib import Path
from PySide6.QtCore import QThread, Signal, QTimer
from PySide6.QtGui import QColor, QDesktopServices
from PySide6.QtCore import QUrl
from PySide6.QtWidgets import (QApplication, QMainWindow, QWidget, QVBoxLayout, QHBoxLayout, QFormLayout, QTabWidget, QLabel, QLineEdit, QPushButton, QSpinBox, QComboBox, QPlainTextEdit, QFileDialog, QInputDialog, QMessageBox, QSplitter, QScrollArea, QColorDialog)
from release_build import build_project, source_digest

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "DragonShip Tools" / "Le Dragon Studio"


def invoke(request):
    env = dict(os.environ)
    env.pop("NODE_OPTIONS", None)
    result = subprocess.run([str(ROOT / "runtime" / "node.exe"), str(ROOT / "distribution" / "studio-cli.cjs")], input=json.dumps(request), text=True, encoding="utf-8", capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), env=env, timeout=600)
    if not result.stdout:
        raise ValueError("Le service du Studio n’a pas répondu.")
    value = json.loads(result.stdout)
    if not value.get("ok"):
        raise ValueError(value.get("error", "Opération échouée."))
    return value["result"]


class Job(QThread):
    result = Signal(object)
    failed = Signal(str)

    def __init__(self, function, parent):
        super().__init__(parent)
        self.function = function

    def run(self):
        try:
            self.result.emit(self.function())
        except Exception as error:
            self.failed.emit(str(error))
        finally:
            self.function = None


class Studio(QMainWindow):
    def __init__(self):
        super().__init__()
        DATA.mkdir(parents=True, exist_ok=True)
        (DATA / "releases").mkdir(exist_ok=True)
        self.setWindowTitle("Le Dragon Studio · Thèmes et releases")
        self.resize(1320, 900)
        self.setMinimumSize(1000, 700)
        self.theme = invoke({"action": "theme:default"})
        self.job = None
        self.token = ""
        self.prepared = ""
        self.build_result = None
        self.previous_index = ""
        central = QWidget()
        outer = QVBoxLayout(central)
        outer.setContentsMargins(28, 24, 28, 24)
        title = QLabel("Le Dragon Studio")
        title.setStyleSheet("font-size:30px;font-weight:700")
        outer.addWidget(title)
        outer.addWidget(QLabel("Créer un thème · Vérifier le socle · Préparer · Signer · Déployer"))
        self.tabs = QTabWidget()
        outer.addWidget(self.tabs, 1)
        self.log = QPlainTextEdit()
        self.log.setReadOnly(True)
        self.log.setMaximumHeight(140)
        self.log.setPlaceholderText("Résultats des contrôles et de la publication")
        outer.addWidget(self.log)
        self.setCentralWidget(central)
        self.make_theme_tab()
        self.make_release_tab()
        self.make_github_tab()
        self.make_emergency_tab()
        self.setStyleSheet("QMainWindow,QWidget{background:#131720;color:#edf1f9;font-family:Segoe UI;font-size:17px} QTabWidget::pane{border:1px solid #384355;border-radius:10px} QLineEdit,QPlainTextEdit,QComboBox,QSpinBox{background:#1c2330;border:1px solid #46536a;border-radius:7px;padding:9px;selection-background-color:#704250} QPushButton{background:#293447;border:1px solid #4a5870;border-radius:8px;padding:11px 16px;min-height:24px} QPushButton:hover{background:#394863} QPushButton:disabled{color:#8791a0} QTabBar::tab{padding:14px 20px} QTabBar::tab:selected{background:#303c51} QLabel{background:transparent}")
        self.update_preview()

    def page(self, title):
        widget = QWidget()
        layout = QVBoxLayout(widget)
        layout.setContentsMargins(22, 22, 22, 22)
        self.tabs.addTab(widget, title)
        return widget, layout

    def button(self, label, callback, layout):
        button = QPushButton(label)
        button.clicked.connect(callback)
        layout.addWidget(button)
        return button

    def run_job(self, function, callback=None):
        if self.job and self.job.isRunning():
            return
        self.tabs.setEnabled(False)
        self.log.appendPlainText("Opération en cours…")
        self.job = Job(function, self)
        def success(result):
            self.tabs.setEnabled(True)
            if callback:
                callback(result)
            else:
                self.log.appendPlainText(json.dumps(result, ensure_ascii=False, indent=2))
        self.job.result.connect(success)
        self.job.failed.connect(lambda message: (self.tabs.setEnabled(True), self.log.appendPlainText(message)))
        self.job.start()

    def make_theme_tab(self):
        page, layout = self.page("Thèmes")
        row = QHBoxLayout()
        layout.addLayout(row)
        form = QFormLayout()
        row.addLayout(form, 1)
        self.theme_fields = {}
        for key, label in [("id", "Identifiant"), ("name", "Nom du thème")]:
            field = QLineEdit(self.theme[key])
            self.theme_fields[key] = field
            form.addRow(label, field)
        labels = {"background": "Fond du dashboard", "surface": "Cartes et panneaux", "raised": "Éléments actifs", "text": "Texte principal", "muted": "Texte secondaire", "border": "Bordures", "accent": "Accent", "success": "Succès", "warning": "Attention", "danger": "Erreur"}
        for key, color in self.theme["colors"].items():
            field = QLineEdit(color)
            field.textChanged.connect(self.update_preview)
            self.theme_fields[key] = field
            form.addRow(labels[key], field)
        self.preview = QWidget()
        row.addWidget(self.preview, 2)
        pv = QVBoxLayout(self.preview)
        pv.setContentsMargins(28, 28, 28, 28)
        pv.addWidget(QLabel("APERÇU DU HUB"))
        pv.addWidget(QLabel("Dashboard    |    Gemini    |    Paramètres"))
        pv.addSpacing(20)
        heading = QLabel("Que veux-tu faire aujourd’hui ?")
        heading.setWordWrap(True)
        heading.setStyleSheet("font-size:28px;font-weight:600")
        pv.addWidget(heading)
        pv.addWidget(QLineEdit("Chercher sur Google ou préparer un prompt…"))
        self.preview_action = QPushButton("↗  Gemini · Ouvrir")
        pv.addWidget(self.preview_action)
        pv.addWidget(QPushButton("Antigravity · Lancer l’application"))
        pv.addWidget(QPushButton("Drive · Installer"))
        pv.addWidget(QLabel("Les sites conservent leur propre apparence."))
        pv.addStretch()
        metrics = QHBoxLayout()
        layout.addLayout(metrics)
        self.metric_fields = {}
        for key, limits in {"fontSize": (16, 24), "controlHeight": (44, 64), "tabHeight": (48, 72), "siteIconSize": (28, 48), "radius": (4, 24)}.items():
            box = QSpinBox()
            box.setRange(*limits)
            box.setValue(self.theme["metrics"][key])
            box.valueChanged.connect(self.update_preview)
            self.metric_fields[key] = box
            metrics.addWidget(QLabel(key))
            metrics.addWidget(box)
        actions = QHBoxLayout()
        layout.addLayout(actions)
        self.button("Importer un thème", self.import_theme, actions)
        self.button("Valider et exporter", self.export_theme, actions)
        self.button("Ouvrir le guide des thèmes", lambda: QDesktopServices.openUrl(QUrl("https://github.com/thedragonship/le-dragon-google-hub/blob/main/docs/THEMES.md")), actions)

    def current_theme(self):
        theme = copy.deepcopy(self.theme)
        for key in ["id", "name"]:
            theme[key] = self.theme_fields[key].text().strip()
        theme["colors"] = {key: self.theme_fields[key].text().strip() for key in self.theme["colors"]}
        theme["metrics"] = {key: field.value() for key, field in self.metric_fields.items()}
        return theme

    def update_preview(self):
        if not hasattr(self, "metric_fields"):
            return
        theme = self.current_theme()
        c, m = theme["colors"], theme["metrics"]
        if not all(QColor(value).isValid() and len(value) == 7 and value.startswith("#") for value in c.values()):
            return
        self.preview.setStyleSheet(f"QWidget{{background:{c['background']};color:{c['text']};font-size:{m['fontSize']}px;border-radius:{m['radius']}px}} QPushButton,QLineEdit{{background:{c['surface']};border:1px solid {c['border']};padding:12px;min-height:{m['controlHeight']-24}px}} QLabel{{background:transparent}}")
        self.preview_action.setStyleSheet(f"background:{c['raised']};border:2px solid {c['accent']}")

    def import_theme(self):
        file, _ = QFileDialog.getOpenFileName(self, "Importer", "", "Thème Dragon (*.json)")
        if not file:
            return
        try:
            if Path(file).stat().st_size > 65536:
                raise ValueError("Thème trop volumineux.")
            theme = json.loads(Path(file).read_text(encoding="utf-8"))
            invoke({"action": "theme:validate", "theme": theme})
            self.theme = theme
            for key in ["id", "name"]:
                self.theme_fields[key].setText(theme[key])
            for key, value in theme["colors"].items():
                self.theme_fields[key].setText(value)
            for key, value in theme["metrics"].items():
                self.metric_fields[key].setValue(value)
            self.update_preview()
        except Exception as error:
            self.log.appendPlainText(str(error))

    def export_theme(self):
        try:
            theme = invoke({"action": "theme:validate", "theme": self.current_theme()})
            file, _ = QFileDialog.getSaveFileName(self, "Exporter le thème", str(DATA / (theme["id"] + ".dragon-theme.json")), "Thème Dragon (*.json)")
            if file:
                Path(file).write_text(json.dumps(theme, ensure_ascii=False, indent=2), encoding="utf-8")
                self.log.appendPlainText("Thème validé et exporté : " + file)
        except Exception as error:
            self.log.appendPlainText(str(error))

    def folder_field(self, form, label, default=""):
        row = QHBoxLayout()
        field = QLineEdit(default)
        row.addWidget(field)
        self.button("Parcourir", lambda: self.choose_folder(field), row)
        form.addRow(label, row)
        return field

    def choose_folder(self, field):
        directory = QFileDialog.getExistingDirectory(self, "Choisir le dossier", field.text())
        if directory:
            field.setText(directory)

    def make_release_tab(self):
        _, layout = self.page("Préparer et vérifier")
        layout.addWidget(QLabel("Une publication utilise un numéro unique croissant, partagé entre ressources et application."))
        form = QFormLayout()
        layout.addLayout(form)
        self.kind = QComboBox()
        self.kind.addItems(["Contenu · thèmes, services et disposition", "Application complète · compiler le projet", "Interface fonctionnelle · dossier ui déjà compilé"])
        form.addRow("Type", self.kind)
        self.source = self.folder_field(form, "Dossier source")
        self.output = self.folder_field(form, "Versions préparées", str(DATA / "releases"))
        self.version = QLineEdit("0.3.0")
        form.addRow("Version", self.version)
        self.sequence = QSpinBox()
        self.sequence.setRange(1, 2147483647)
        form.addRow("Numéro de publication", self.sequence)
        self.pinnable = QLineEdit()
        self.pinnable.setPlaceholderText("Exemple : 0.3.0, 0.4.2")
        form.addRow("Versions stables conservables", self.pinnable)
        self.key_file = QLineEdit(str(DATA / "signing" / "release-private.pem"))
        form.addRow("Clé privée chiffrée", self.key_file)
        self.notes = QPlainTextEdit()
        self.notes.setPlaceholderText("Notes publiques de la release")
        self.notes.setMaximumHeight(120)
        form.addRow("Changements", self.notes)
        self.button("Créer une clé de signature locale", self.create_key, layout)
        self.button("1 · Compiler et vérifier la release complète", self.compile_release, layout)
        self.button("2 · Préparer et signer la publication", self.prepare, layout)
        self.button("Exporter la configuration publique de confiance", self.export_trust, layout)
        self.button("Synchroniser le dernier index signé", self.sync_index, layout)
        layout.addWidget(QLabel("La compilation exécute les scripts du projet local sélectionné. Utiliser uniquement votre code source de confiance."))
        layout.addStretch()

    def secret(self, title):
        value, ok = QInputDialog.getText(self, title, "Phrase secrète de la clé (12 caractères minimum)", QLineEdit.EchoMode.Password)
        return value if ok else None

    def create_key(self):
        phrase = self.secret("Créer la clé")
        if not phrase:
            return
        again = self.secret("Confirmer la phrase secrète")
        if phrase != again:
            self.log.appendPlainText("Les phrases secrètes diffèrent.")
            return
        request = {"action": "key:create", "file": self.key_file.text(), "passphrase": phrase}
        self.run_job(lambda: invoke(request), lambda result: self.log.appendPlainText("Clé créée hors du dépôt. Conserver une sauvegarde chiffrée. Empreinte publique : " + result["fingerprint"]))

    def export_trust(self):
        file, _ = QFileDialog.getSaveFileName(self, "Configuration publique pour le Hub", str(DATA / "update-trust.json"), "JSON (*.json)")
        if file:
            request = {"action": "trust:export", "publicKeyFile": self.key_file.text() + ".pub", "repository": self.repository.text().strip(), "file": file, **self.emergency_public_config()}
            self.run_job(lambda: invoke(request), lambda _: self.log.appendPlainText("Configuration publique exportée. À intégrer à la distribution initiale du Hub : " + file))

    def sync_index(self):
        file = str(DATA / "last-index.json")
        request = {"action": "release:sync", "publicKeyFile": self.key_file.text() + ".pub", "repository": self.repository.text().strip(), "file": file, **self.emergency_public_config()}
        def done(result):
            self.previous_index = file
            self.sequence.setValue(result["sequence"] + 1)
            self.log.appendPlainText("Flux signé synchronisé. Les paquets des autres catégories seront conservés dans la prochaine publication.")
        self.run_job(lambda: invoke(request), done)

    def compile_release(self):
        source = self.source.text()
        out = str(Path(self.output.text()) / ("application-" + uuid.uuid4().hex[:12] + ".zip"))
        def done(result):
            self.build_result = result
            self.log.appendPlainText("Compilation, tests et inventaire validés. Paquet : " + result["packageFile"])
        self.run_job(lambda: build_project(source, out), done)

    def prepare(self):
        try:
            full = self.kind.currentIndex() == 1
            if full:
                if not self.build_result:
                    raise ValueError("Compilez et vérifiez le projet avant de signer.")
                report = json.loads(Path(self.build_result["reportFile"]).read_text(encoding="utf-8"))
                if str(Path(self.source.text()).resolve()) != report["sourceDirectory"] or source_digest(Path(report["sourceDirectory"])) != report["sourceSha256"]:
                    raise ValueError("Le code source a changé. Relancez la vérification.")
            phrase = self.secret("Signer la publication")
            if phrase is None:
                return
            request = {"action": "application:prepare" if full else "release:prepare", "kind": "features" if self.kind.currentIndex() == 2 else "resources", "source": self.source.text(), "output": self.output.text(), "repository": self.repository.text().strip(), "keyFile": self.key_file.text(), "passphrase": phrase, "version": self.version.text().strip(), "sequence": self.sequence.value(), "notes": self.notes.toPlainText()}
            request["previousIndexFile"] = self.previous_index
            request.update(self.emergency_public_config())
            if self.pinnable.text().strip():
                request["pinnableVersions"] = [v.strip() for v in self.pinnable.text().split(",") if v.strip()]
            if full:
                request.update(self.build_result)
            self.run_job(lambda: invoke(request), self.prepared_release)
        except Exception as error:
            self.log.appendPlainText(str(error))

    def prepared_release(self, result):
        self.prepared = result["directory"]
        self.release_dir.setText(self.prepared)
        self.trust_file.setText(str(Path(self.prepared) / "trust.public.json"))
        self.log.appendPlainText("Release signée, prête à contrôler puis déployer : " + self.prepared)

    def make_github_tab(self):
        _, layout = self.page("GitHub et déploiement")
        form = QFormLayout()
        layout.addLayout(form)
        self.repository = QLineEdit("thedragonship/le-dragon-google-hub")
        form.addRow("Dépôt public", self.repository)
        self.release_dir = self.folder_field(form, "Release signée")
        self.trust_file = QLineEdit()
        form.addRow("Racine de confiance approuvée", self.trust_file)
        self.button("Connecter GitHub pour cette session", self.connect_github, layout)
        self.button("Inspecter le dépôt", lambda: self.github_action("github:inspect"), layout)
        self.button("3 · Déployer comme brouillon GitHub", lambda: self.github_action("github:draft"), layout)
        self.button("4 · Publier la release pour les utilisateurs", self.publish, layout)
        self.button("Ouvrir les releases du dépôt", lambda: QDesktopServices.openUrl(QUrl("https://github.com/" + self.repository.text().strip() + "/releases")), layout)
        info = QLabel("GitHub héberge le flux et les paquets. Le jeton reste en mémoire pendant cette session ; la clé privée n’est jamais envoyée à GitHub.\nLa mise à jour automatique des ressources est implémentée côté client. L’installation automatique d’une version complète reste à intégrer au lanceur du Hub.")
        info.setWordWrap(True)
        layout.addWidget(info)
        layout.addStretch()

    def connect_github(self):
        token, ok = QInputDialog.getText(self, "GitHub", "Jeton finement limité à ce dépôt · Contents: read/write", QLineEdit.EchoMode.Password)
        if ok:
            self.token = token.strip()
            self.log.appendPlainText("Connexion disponible pour cette session. Aucun jeton enregistré sur disque.")

    def github_action(self, action):
        request = {"action": action, "repository": self.repository.text().strip(), "directory": self.release_dir.text(), "trustFile": self.trust_file.text(), "token": self.token}
        self.run_job(lambda: invoke(request))

    def publish(self):
        if QMessageBox.question(self, "Publier la release", "Publier ce brouillon signé dans le dépôt public ? Les utilisateurs configurés sur ce flux pourront le recevoir.") == QMessageBox.StandardButton.Yes:
            self.github_action("github:publish")

    def emergency_public_config(self):
        public = self.emergency_key.text() + ".pub"
        return {"emergencyPublicKeyFile": public} if Path(public).is_file() else {}

    def make_emergency_tab(self):
        _, layout = self.page("Rappel d’urgence")
        notice = QLabel("Un rappel signé prime sur « Plus tard » et sur les versions conservables. Il doit désigner une version de secours vérifiée. La clé de rappel est distincte de la clé de publication.")
        notice.setWordWrap(True)
        layout.addWidget(notice)
        form = QFormLayout()
        layout.addLayout(form)
        self.emergency_key = QLineEdit(str(DATA / "signing" / "emergency-private.pem"))
        form.addRow("Clé de rappel chiffrée", self.emergency_key)
        self.recall_versions = QLineEdit()
        form.addRow("Versions à rappeler (virgules)", self.recall_versions)
        self.recall_hashes = QPlainTextEdit()
        self.recall_hashes.setMaximumHeight(100)
        form.addRow("SHA-256 des paquets à rappeler (un par ligne)", self.recall_hashes)
        self.fallback_index = QLineEdit()
        form.addRow("Fichier stable.json d’une release de secours", self.fallback_index)
        self.button("Choisir l’index de secours", self.choose_fallback, layout)
        self.recall_reason = QPlainTextEdit()
        self.recall_reason.setMaximumHeight(100)
        form.addRow("Motif public du rappel", self.recall_reason)
        self.button("Créer la clé de rappel distincte", self.create_emergency_key, layout)
        self.button("Préparer le rappel avec les deux signatures", self.prepare_recall, layout)
        layout.addStretch()

    def choose_fallback(self):
        file, _ = QFileDialog.getOpenFileName(self, "Index de secours signé", "", "Index signé (*.json)")
        if file:
            self.fallback_index.setText(file)

    def create_emergency_key(self):
        phrase = self.secret("Créer la clé de rappel")
        if not phrase:
            return
        again = self.secret("Confirmer la phrase secrète du rappel")
        if phrase != again:
            self.log.appendPlainText("Les phrases secrètes diffèrent.")
            return
        req = {"action": "key:create", "file": self.emergency_key.text(), "passphrase": phrase}
        self.run_job(lambda: invoke(req), lambda result: self.log.appendPlainText("Clé de rappel créée. Réexporter la configuration publique avant la première distribution : " + result["fingerprint"]))

    def prepare_recall(self):
        if not self.previous_index:
            self.log.appendPlainText("Synchronisez le dernier index signé avant de préparer un rappel.")
            return
        phrase = self.secret("Signature de publication")
        if phrase is None:
            return
        emergency_phrase = self.secret("Signature de rappel")
        if emergency_phrase is None:
            return
        req = {"action": "emergency:prepare", "keyFile": self.key_file.text(), "passphrase": phrase, "emergencyKeyFile": self.emergency_key.text(), "emergencyPassphrase": emergency_phrase, "previousIndexFile": self.previous_index, "fallbackIndexFile": self.fallback_index.text(), "sequence": self.sequence.value(), "output": self.output.text(), "repository": self.repository.text().strip(), "reason": self.recall_reason.toPlainText(), "affectedVersions": [v.strip() for v in self.recall_versions.text().split(",") if v.strip()], "affectedHashes": [v.strip() for v in self.recall_hashes.toPlainText().splitlines() if v.strip()], **self.emergency_public_config()}
        self.run_job(lambda: invoke(req), self.prepared_release)

    def closeEvent(self, event):
        if self.job and self.job.isRunning():
            self.log.appendPlainText("Attendre la fin du contrôle ou de la publication avant de fermer.")
            event.ignore()
        else:
            self.token = ""
            event.accept()


def main():
    app = QApplication(sys.argv)
    app.setApplicationName("Le Dragon Studio")
    window = Studio()
    window.show()
    if "--smoke-test" in sys.argv:
        def capture():
            destination = Path(sys.argv[sys.argv.index("--smoke-test") + 1])
            window.grab().save(str(destination))
            app.quit()
        QTimer.singleShot(1500, capture)
    return app.exec()


if __name__ == "__main__":
    sys.exit(main())
