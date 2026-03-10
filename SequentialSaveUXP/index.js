const { entrypoints } = require("uxp");
const { app } = require("photoshop");

// UXP エントリーポイントの設定
entrypoints.setup({
    commands: {
        openDialog: () => {
            const dialog = document.getElementById("main-dialog");
            if (dialog) {
                dialog.showModal();
            }
        }
    }
});

// 各種イベントリスナーの設定
document.addEventListener("DOMContentLoaded", () => {
    // テストボタン
    const btnTest = document.getElementById("btn-test");
    if (btnTest) {
        btnTest.addEventListener("click", () => {
            const activeDoc = app.activeDocument;
            const docInfo = activeDoc ? activeDoc.name : "開いているドキュメントがありません";
            app.showAlert(`テスト成功！\nアクティブドキュメント: ${docInfo}`);
        });
    }

    // 閉じるボタン (ダイアログ用)
    const btnClose = document.getElementById("btn-close");
    if (btnClose) {
        btnClose.addEventListener("click", () => {
            document.getElementById("main-dialog").close();
        });
    }
});
