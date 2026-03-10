const { entrypoints } = require("uxp");
const { app } = require("photoshop");
const uxp = require("uxp");
const fs = uxp.storage.localFileSystem;
const { extractComponents, performThreeStageSort, getNextSequentialInfo } = require("./logic.js");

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

// =====================================================================
// sp-textfield にプログラムから値をセットして画面に表示させる
// UXPのWebComponentは .value= では画面更新されないため setAttribute が必要
function setFieldValue(el, val) {
    if (!el) return;
    const strVal = String(val);
    el.setAttribute("value", strVal); // 画面を再描画させる
    el.value = strVal;                // 内部値も同期
}

// sp-picker の値を取得（3段階フォールバック）
function getPickerValue(el) {
    if (!el) return null;
    if (el.value !== undefined && el.value !== null && el.value !== "") return String(el.value);
    const sel = el.querySelector("sp-menu-item[selected]");
    if (sel) return sel.getAttribute("value");
    return el.getAttribute("value");
}
// =====================================================================

document.addEventListener("DOMContentLoaded", () => {

    const folderPathInput = document.getElementById("folder-path");
    const inputPrefix = document.getElementById("input-prefix");
    const inputSeqNum = document.getElementById("input-seqnum");
    const inputGroup = document.getElementById("input-group");
    const inputBranch = document.getElementById("input-branch");
    const dropdownSeparator = document.getElementById("dropdown-separator");
    const dropdownDigits = document.getElementById("dropdown-digits");
    const checkAuto = document.getElementById("check-auto");
    const previewFilename = document.getElementById("preview-filename");
    const btnCancel = document.getElementById("btn-cancel");
    const btnOk = document.getElementById("btn-ok");
    const btnBrowse = document.getElementById("btn-browse");

    // パース済みファイルキャッシュ
    let cachedProcessedFiles = [];

    // ====== 桁数取得 ======
    const getDigits = () => {
        const val = parseInt(getPickerValue(dropdownDigits) || "4", 10);
        return isNaN(val) ? 4 : val;
    };

    // ====== プレビュー更新 ======
    const updatePreview = () => {
        const prefix = String(inputPrefix ? inputPrefix.value || "" : "");
        let rawSeq = String(inputSeqNum ? inputSeqNum.value || "" : "");

        // プレビューのみゼロパディング（入力欄は触らない）
        let paddedSeq = rawSeq;
        const numVal = parseInt(rawSeq, 10);
        if (rawSeq !== "" && !isNaN(numVal)) {
            const digits = getDigits();
            const finalDigits = Math.max(digits, String(numVal).length);
            paddedSeq = (Array(finalDigits + 1).join("0") + numVal).slice(-finalDigits);
        }

        const group = inputGroup && inputGroup.value ? "_" + inputGroup.value : "";

        let branch = "";
        if (inputBranch && inputBranch.value && dropdownSeparator) {
            let sepVal = getPickerValue(dropdownSeparator) || "_";
            const actualSep = sepVal === "none" ? "" : sepVal;
            branch = actualSep + inputBranch.value;
        }

        if (previewFilename) {
            previewFilename.textContent = `${prefix}${paddedSeq}${group}${branch}.psd`;
        }
    };

    // ====== 自動連番：sp-textfieldには setAttribute で描画を強制 ======
    const autoFillSequence = () => {
        if (!checkAuto || !checkAuto.checked) return;
        const prefix = inputPrefix ? (inputPrefix.value || "") : "";
        const digits = getDigits();
        const nextInfo = getNextSequentialInfo(cachedProcessedFiles, prefix, digits);
        // setFieldValue で setAttribute を使って画面に描画
        setFieldValue(inputSeqNum, nextInfo.nextNumber);
        updatePreview();
    };

    // ====== イベントリスナー ======
    if (inputPrefix) {
        inputPrefix.addEventListener("input", () => { autoFillSequence(); updatePreview(); });
    }
    [inputSeqNum, inputGroup, inputBranch].forEach(el => {
        if (el) el.addEventListener("input", updatePreview);
    });
    if (dropdownSeparator) dropdownSeparator.addEventListener("change", updatePreview);
    if (dropdownDigits) {
        dropdownDigits.addEventListener("change", () => { autoFillSequence(); updatePreview(); });
    }
    if (checkAuto) {
        checkAuto.addEventListener("change", () => { autoFillSequence(); updatePreview(); });
    }

    // 初期化：sp-pickerの描画完了を待ってから実行
    // UXPのカスタム要素は DOMContentLoaded直後はまだ初期化中のことがある
    setTimeout(() => {
        autoFillSequence();
        updatePreview();
    }, 50);

    // ====== 参照ボタン ======
    if (btnBrowse) {
        btnBrowse.addEventListener("click", async () => {
            try {
                const folder = await fs.getFolder();
                if (!folder) return;
                if (folderPathInput) setFieldValue(folderPathInput, folder.nativePath);
                await updateFileList(folder);
            } catch (err) {
                app.showAlert("フォルダ選択エラー: " + err);
            }
        });
    }

    // ====== ファイルリスト更新 ======
    async function updateFileList(folder) {
        try {
            const entries = await folder.getEntries();
            const psdFiles = entries.filter(e => e.isFile && e.name.toLowerCase().endsWith(".psd"));
            const processedFiles = psdFiles.map(f => ({
                name: f.name,
                file: f,
                components: extractComponents(f.name)
            }));

            cachedProcessedFiles = processedFiles;
            const sortedFiles = performThreeStageSort(processedFiles);

            const fileListEl = document.getElementById("file-list");
            if (!fileListEl) return;

            fileListEl.innerHTML = "";
            sortedFiles.forEach(item => {
                const div = document.createElement("div");
                div.className = "file-item";
                div.textContent = item.name;
                div.addEventListener("click", () => {
                    document.querySelectorAll(".file-item").forEach(el => el.classList.remove("selected"));
                    div.classList.add("selected");
                    // クリック時も setAttribute で確実に描画
                    if (inputPrefix) setFieldValue(inputPrefix, item.components.prefix);
                    const seqRaw = parseInt(item.components.seqNum, 10);
                    if (inputSeqNum) setFieldValue(inputSeqNum, isNaN(seqRaw) ? item.components.seqNum : seqRaw);
                    if (inputGroup) setFieldValue(inputGroup, item.components.group);
                    updatePreview();
                });
                fileListEl.appendChild(div);
            });

            const countEl = document.getElementById("text-total-count");
            if (countEl) countEl.textContent = `総ファイル数: ${sortedFiles.length}`;

            autoFillSequence();
            updatePreview();
        } catch (e) {
            console.error("ファイル読み込みエラー", e);
        }
    }

    // ====== ボタン ======
    if (btnCancel) {
        btnCancel.addEventListener("click", () => {
            document.getElementById("main-dialog").close();
        });
    }
    if (btnOk) {
        btnOk.addEventListener("click", () => {
            app.showAlert("保存処理を実行します...\nファイル名: " + (previewFilename ? previewFilename.textContent : ""));
        });
    }
});
