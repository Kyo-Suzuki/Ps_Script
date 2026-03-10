// テスト用のエントリーポイント
document.addEventListener("DOMContentLoaded", () => {
    const btnTest = document.getElementById("btn-test");
    if (btnTest) {
        btnTest.addEventListener("click", () => {
            const { app } = require("photoshop");
            const activeDoc = app.activeDocument;
            const docInfo = activeDoc ? activeDoc.name : "開いているドキュメントがありません";
            app.showAlert(`テスト成功！\nアクティブドキュメント: ${docInfo}`);
        });
    }
});
