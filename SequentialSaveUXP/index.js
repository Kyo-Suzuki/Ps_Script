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
    // UI要素の取得
    const folderPathInput = document.getElementById("folder-path");
    const inputPrefix = document.getElementById("input-prefix");
    const inputSeqNum = document.getElementById("input-seqnum");
    const inputGroup = document.getElementById("input-group");
    const dropdownSeparator = document.getElementById("dropdown-separator");
    const inputBranch = document.getElementById("input-branch");
    const previewFilename = document.getElementById("preview-filename");
    const btnCancel = document.getElementById("btn-cancel");
    const btnOk = document.getElementById("btn-ok");

    // プレビュー更新関数
    const updatePreview = () => {
        const prefix = inputPrefix.value || "";
        const seq = inputSeqNum.value || "";
        const group = inputGroup.value ? "_" + inputGroup.value : "";

        let branch = "";
        if (inputBranch.value) {
            const sepElement = dropdownSeparator.querySelector("sp-menu-item[selected]") || dropdownSeparator.querySelector("sp-menu-item");
            const sepVal = sepElement ? sepElement.getAttribute("value") : "_";
            const actualSep = sepVal === "none" ? "" : sepVal;
            branch = actualSep + inputBranch.value;
        }

        const filename = `${prefix}${seq}${group}${branch}.psd`;
        previewFilename.textContent = filename;
    };

    // 入力イベントリスナーの設定
    [inputPrefix, inputSeqNum, inputGroup, inputBranch].forEach(input => {
        input.addEventListener("input", updatePreview);
    });

    // ドロップダウンの変更検知
    if (dropdownSeparator) {
        dropdownSeparator.addEventListener("change", (e) => {
            // Spectrum UIのDropdown変更時もプレビュー更新
            updatePreview();
        });
    }

    // 初期化として一度実行
    updatePreview();

    // フォルダ参照ボタン (モック: 今はダミーパスを入れるだけ)
    // btnBrowse.addEventListener("click", () => {
    //     // 後で UXP の fs モジュールを使ってフォルダダイアログを開くよう実装します
    //     folderPathInput.value = "C:/Sample/Folder/Path";
    // });

    // 閉じるボタン
    if (btnCancel) {
        btnCancel.addEventListener("click", () => {
            document.getElementById("main-dialog").close();
        });
    }

    // 保存（OK）ボタン
    if (btnOk) {
        btnOk.addEventListener("click", () => {
            app.showAlert("保存処理を実行します...\nファイル名: " + previewFilename.textContent);
        });
    }
});
