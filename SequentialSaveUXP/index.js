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
    // UI要素の取得（桁数・自動チェックなどの追加取得）
    const folderPathInput = document.getElementById("folder-path");
    const inputPrefix = document.getElementById("input-prefix");
    const inputSeqNum = document.getElementById("input-seqnum");
    const inputGroup = document.getElementById("input-group");
    const dropdownSeparator = document.getElementById("dropdown-separator");
    const inputBranch = document.getElementById("input-branch");
    const previewFilename = document.getElementById("preview-filename");
    const btnCancel = document.getElementById("btn-cancel");
    const btnOk = document.getElementById("btn-ok");

    const checkAuto = document.getElementById("check-auto");
    const dropdownDigits = document.getElementById("dropdown-digits");

    // グローバルにパース済みファイルを保持する配列
    let cachedProcessedFiles = [];

    // 自動で連番を計算して埋める関数
    const autoFillSequence = () => {
        if (checkAuto && checkAuto.checked) {
            const prefix = inputPrefix.value || "";
            let digitsVal = 4;
            if (dropdownDigits) {
                const selectedEl = dropdownDigits.querySelector("sp-menu-item[selected]");
                digitsVal = selectedEl ? parseInt(selectedEl.getAttribute("value"), 10) : 4;
            }

            const nextInfo = getNextSequentialInfo(cachedProcessedFiles, prefix, digitsVal);
            inputSeqNum.value = nextInfo.nextNumber; // 入力欄には「ゼロ埋めしない純粋な数字」を入れる
        }
    };

    // プレビュー更新関数
    const updatePreview = () => {
        const prefix = inputPrefix.value || "";

        // 桁数パディング処理（内部変数のみ。入力欄は上書きしない）
        let rawSeq = inputSeqNum.value || "";
        let paddedSeq = rawSeq;
        if (rawSeq !== "" && !isNaN(parseInt(rawSeq, 10))) {
            let digitsVal = 4;
            if (dropdownDigits) {
                const selectedEl = dropdownDigits.querySelector("sp-menu-item[selected]") || dropdownDigits.querySelector("sp-menu-item");
                digitsVal = selectedEl ? parseInt(selectedEl.getAttribute("value"), 10) : 4;
            }
            let actualNumLength = rawSeq.replace(/^0+/, '').length || 1;
            let finalDigits = Math.max(digitsVal, actualNumLength);
            paddedSeq = (Array(finalDigits + 1).join("0") + parseInt(rawSeq, 10)).slice(-finalDigits);
        }

        const group = inputGroup.value ? "_" + inputGroup.value : "";

        let branch = "";
        if (inputBranch.value) {
            const sepElement = dropdownSeparator.querySelector("sp-menu-item[selected]") || dropdownSeparator.querySelector("sp-menu-item");
            const sepVal = sepElement ? sepElement.getAttribute("value") : "_";
            const actualSep = sepVal === "none" ? "" : sepVal;
            branch = actualSep + inputBranch.value;
        }

        const filename = `${prefix}${paddedSeq}${group}${branch}.psd`;
        previewFilename.textContent = filename;
    };

    // プレフィックスの変更時に「自動連番」と「プレビュー」を更新
    inputPrefix.addEventListener("input", () => {
        autoFillSequence();
        updatePreview();
    });

    [inputSeqNum, inputGroup, inputBranch].forEach(input => {
        input.addEventListener("input", updatePreview);
    });

    // ドロップダウンの変更検知
    if (dropdownSeparator) dropdownSeparator.addEventListener("change", updatePreview);

    // 桁数ドロップダウンが変更された時の処理
    if (dropdownDigits) {
        dropdownDigits.addEventListener("change", (e) => {
            // Spectrumのバグ対応: event.target.valueを使って現在選択された取得
            const selectedVal = e.target.value;
            // メニューアイテムのselected状態を明示的に更新する処理を入れるとより確実です
            const items = dropdownDigits.querySelectorAll("sp-menu-item");
            items.forEach(item => {
                if (item.getAttribute("value") === selectedVal) {
                    item.setAttribute("selected", "true");
                } else {
                    item.removeAttribute("selected");
                }
            });

            // autoFillSequenceは入力欄に純粋な数字を入れるだけなので、プレビュー更新だけでもOKだが連動させる
            autoFillSequence();
            updatePreview();
        });
    }

    if (checkAuto) checkAuto.addEventListener("change", () => { autoFillSequence(); updatePreview(); });

    // 初期化として一度実行
    updatePreview();

    // ファイルシステムとロジックの準備
    const { storage } = require("uxp");
    const fs = storage.localFileSystem;
    const { extractComponents, performThreeStageSort, getNextSequentialInfo } = require("./logic.js");

    // 参照ボタン処理
    const btnBrowse = document.getElementById("btn-browse");
    if (btnBrowse) {
        btnBrowse.addEventListener("click", async () => {
            try {
                const folder = await fs.getFolder();
                if (!folder) return; // ユーザーキャンセル

                folderPathInput.value = folder.nativePath;
                await updateFileList(folder);
            } catch (err) {
                app.showAlert("フォルダ選択エラー: " + err);
            }
        });
    }

    // ファイルリストの更新処理
    async function updateFileList(folder) {
        try {
            let entries = await folder.getEntries();
            let psdFiles = entries.filter(e => e.isFile && e.name.toLowerCase().endsWith('.psd'));

            let processedFiles = [];
            for (let f of psdFiles) {
                processedFiles.push({
                    name: f.name,
                    file: f,
                    components: extractComponents(f.name)
                });
            }

            // パース済みファイルをグローバルに保持
            cachedProcessedFiles = processedFiles;

            // JSX由来の3段階ソートロジック
            let sortedFiles = performThreeStageSort(processedFiles);

            // リストの描画
            let fileListEl = document.getElementById("file-list");
            if (!fileListEl) return;

            fileListEl.innerHTML = ""; // クリア
            let total = 0;
            sortedFiles.forEach(item => {
                let div = document.createElement("div");
                div.className = "file-item";
                div.textContent = item.name;

                // クリックでファイル名から連番情報を埋める処理 (モック)
                div.addEventListener("click", () => {
                    document.querySelectorAll(".file-item").forEach(el => el.classList.remove("selected"));
                    div.classList.add("selected");

                    inputPrefix.value = item.components.prefix;
                    inputSeqNum.value = item.components.seqNum;
                    inputGroup.value = item.components.group;
                    // 枝番は別途処理が必要だが今は簡易的に
                    updatePreview();
                });

                fileListEl.appendChild(div);
                total++;
            });
            document.getElementById("text-total-count").textContent = `総ファイル数: ${total}`;

            // ファイルを読み込んだ後、現在の接頭辞に対して連番を自動計算
            autoFillSequence();
            updatePreview();

        } catch (e) {
            console.error("ファイル読み込みエラー", e);
        }
    }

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
