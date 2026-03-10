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

// ネイティブ select の値取得（シンプルに .value）
function getSelectValue(el, defaultVal) {
    if (!el) return defaultVal || "";
    return el.value || defaultVal || "";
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
    const btnCurrentFolder = document.getElementById("btn-current-folder");
    const btnUpFolder = document.getElementById("btn-up-folder");
    const btnSort = document.getElementById("btn-sort");
    const btnRefresh = document.getElementById("btn-refresh");
    const btnRename = document.getElementById("btn-rename");
    const btnDelete = document.getElementById("btn-delete");
    const btnClearHistory = document.getElementById("btn-clear-history");
    const btnOverwrite = document.getElementById("btn-overwrite");

    // パース済みファイルキャッシュと状態管理
    let cachedProcessedFiles = [];
    let currentFolderEntry = null;
    let isSortDescending = true; // デフォルトは降順

    // ====== 桁数取得（ネイティブselect） ======
    const getDigits = () => {
        const val = parseInt(getSelectValue(dropdownDigits, "4"), 10);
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
            let sepVal = getSelectValue(dropdownSeparator, "_");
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

    // ====== 履歴機能（localStorageを使用） ======
    const HISTORY_KEY_PREFIX = "seqSave_prefixHistory";
    const HISTORY_KEY_GROUP = "seqSave_groupHistory";
    const dropdownPrefixHistory = document.getElementById("dropdown-prefix-history");
    const dropdownGroupHistory = document.getElementById("dropdown-group-history");

    const loadHistory = () => {
        try {
            const prefixStr = localStorage.getItem(HISTORY_KEY_PREFIX);
            const groupStr = localStorage.getItem(HISTORY_KEY_GROUP);
            const prefixes = prefixStr ? JSON.parse(prefixStr) : [];
            const groups = groupStr ? JSON.parse(groupStr) : [];

            // セレクトボックスの再構築
            if (dropdownPrefixHistory) {
                dropdownPrefixHistory.innerHTML = '<option value="">(履歴なし)</option>';
                prefixes.forEach(p => {
                    const opt = document.createElement("option");
                    opt.value = opt.textContent = p;
                    dropdownPrefixHistory.appendChild(opt);
                });
            }
            if (dropdownGroupHistory) {
                dropdownGroupHistory.innerHTML = '<option value="">(履歴なし)</option>';
                groups.forEach(g => {
                    const opt = document.createElement("option");
                    opt.value = opt.textContent = g;
                    dropdownGroupHistory.appendChild(opt);
                });
            }
        } catch (e) {
            console.error("履歴の読み込みエラー", e);
        }
    };

    const saveHistory = (prefix, group) => {
        try {
            if (prefix) {
                let prefixes = JSON.parse(localStorage.getItem(HISTORY_KEY_PREFIX) || "[]");
                if (!prefixes.includes(prefix)) prefixes.unshift(prefix);
                if (prefixes.length > 10) prefixes.pop(); // 最新10件
                localStorage.setItem(HISTORY_KEY_PREFIX, JSON.stringify(prefixes));
            }
            if (group) {
                let groups = JSON.parse(localStorage.getItem(HISTORY_KEY_GROUP) || "[]");
                if (!groups.includes(group)) groups.unshift(group);
                if (groups.length > 10) groups.pop(); // 最新10件
                localStorage.setItem(HISTORY_KEY_GROUP, JSON.stringify(groups));
            }
            loadHistory();
        } catch (e) {
            console.error("履歴の保存エラー", e);
        }
    };

    // 履歴ドロップダウン変化時
    if (dropdownPrefixHistory) {
        dropdownPrefixHistory.addEventListener("change", () => {
            const val = getSelectValue(dropdownPrefixHistory, "");
            if (val && inputPrefix) {
                setFieldValue(inputPrefix, val);
                autoFillSequence();
                updatePreview();
            }
        });
    }
    if (dropdownGroupHistory) {
        dropdownGroupHistory.addEventListener("change", () => {
            const val = getSelectValue(dropdownGroupHistory, "");
            if (val && inputGroup) {
                setFieldValue(inputGroup, val);
                updatePreview();
            }
        });
    }

    if (btnClearHistory) {
        btnClearHistory.addEventListener("click", () => {
            localStorage.removeItem(HISTORY_KEY_PREFIX);
            localStorage.removeItem(HISTORY_KEY_GROUP);
            loadHistory();
            app.showAlert("履歴を消去しました。");
        });
    }

    // ====== イベントリスナー ======
    if (inputPrefix) {
        inputPrefix.addEventListener("input", () => { autoFillSequence(); updatePreview(); });
    }
    [inputSeqNum, inputGroup, inputBranch].forEach(el => {
        if (el) el.addEventListener("input", updatePreview);
    });
    // ネイティブ select は change イベントが確実に発火する
    if (dropdownSeparator) dropdownSeparator.addEventListener("change", () => { updatePreview(); });
    if (dropdownDigits) {
        dropdownDigits.addEventListener("change", () => { autoFillSequence(); updatePreview(); });
    }
    if (checkAuto) {
        checkAuto.addEventListener("change", () => { autoFillSequence(); updatePreview(); });
    }

    // 初期化：描画待ち＆履歴読み込み
    setTimeout(() => {
        loadHistory();
        autoFillSequence();
        updatePreview();
    }, 50);

    // ====== 参照ボタン ======
    if (btnBrowse) {
        btnBrowse.addEventListener("click", async () => {
            try {
                const folder = await fs.getFolder();
                if (!folder) return;
                currentFolderEntry = folder;
                if (folderPathInput) setFieldValue(folderPathInput, folder.nativePath);
                await updateFileList(folder);
            } catch (err) {
                app.showAlert("フォルダ選択エラー: " + err);
            }
        });
    }

    // ====== 上のフォルダへボタン ======
    if (btnUpFolder) {
        btnUpFolder.addEventListener("click", async () => {
            try {
                if (!currentFolderEntry) {
                    app.showAlert("現在のフォルダが設定されていません。");
                    return;
                }
                const path = currentFolderEntry.nativePath;
                const isWin = path.indexOf("\\") > -1;
                const sep = isWin ? "\\" : "/";
                const parentPath = path.substring(0, path.lastIndexOf(sep));

                if (!parentPath || parentPath === path || !parentPath.includes(sep)) {
                    app.showAlert("これ以上上の階層には移動できません。");
                    return;
                }

                // nativePath を直接渡す
                const parentFolder = await fs.getEntryWithUrl(parentPath);
                if (parentFolder && parentFolder.isFolder) {
                    currentFolderEntry = parentFolder;
                    if (folderPathInput) setFieldValue(folderPathInput, parentPath);
                    await updateFileList(parentFolder);
                }
            } catch (err) {
                app.showAlert("一つ上のフォルダへのアクセス権限がないか、移動に失敗しました。\n" + err.message);
            }
        });
    }

    // ====== 現在のフォルダへボタン ======
    if (btnCurrentFolder) {
        btnCurrentFolder.addEventListener("click", async () => {
            try {
                if (!app.documents.length) {
                    app.showAlert("ドキュメントが開かれていません。");
                    return;
                }
                const docPath = app.activeDocument.path;
                if (!docPath) {
                    app.showAlert("ドキュメントがまだ保存されていません。");
                    return;
                }
                // UXP API でネイティブパスからフォルダEntryを取得 (OSネイティブパスを投げる)
                // ※権限周りで直接取得できない場合があるため、その時はアラートにする
                try {
                    // 親フォルダのパス (単純な文字列処理)
                    const isWin = docPath.indexOf("\\") > -1;
                    const sep = isWin ? "\\" : "/";
                    const folderPath = docPath.substring(0, docPath.lastIndexOf(sep));
                    // nativePath をそのまま getEntryWithUrl に渡すのがUXPの現在の仕様
                    const folder = await fs.getEntryWithUrl(folderPath);
                    if (folder && folder.isFolder) {
                        currentFolderEntry = folder;
                        if (folderPathInput) setFieldValue(folderPathInput, folderPath);
                        await updateFileList(folder);
                    }
                } catch (e) {
                    app.showAlert("現在のフォルダへのアクセス権限がないか、取得に失敗しました。\n" + e.message);
                }
            } catch (err) {
                app.showAlert("エラー: " + err);
            }
        });
    }

    // ====== 更新ボタン ======
    if (btnRefresh) {
        btnRefresh.addEventListener("click", async () => {
            if (currentFolderEntry) {
                await updateFileList(currentFolderEntry);
            } else {
                app.showAlert("フォルダが選択されていません。");
            }
        });
    }

    // ====== ソート切り替えボタン ======
    if (btnSort) {
        btnSort.addEventListener("click", () => {
            if (!cachedProcessedFiles.length) return;
            isSortDescending = !isSortDescending;
            btnSort.textContent = isSortDescending ? "↓ 降順" : "↑ 昇順";
            // 再描画
            if (currentFolderEntry) updateFileList(currentFolderEntry);
        });
    }

    // TODO: リネーム、削除、１つ上のフォルダへ、同名保存、などは順次実装予定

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
            let sortedFiles = performThreeStageSort(processedFiles);

            // 昇順・降順の切り替え
            if (!isSortDescending) {
                sortedFiles = sortedFiles.reverse();
            }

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

                    // 接頭辞とグループをセット
                    if (inputPrefix) setFieldValue(inputPrefix, item.components.prefix);
                    if (inputGroup) setFieldValue(inputGroup, item.components.group);

                    // シングルクリック：その接頭辞における「次の最大連番」を算出してセット
                    const digits = getDigits();
                    const nextInfo = getNextSequentialInfo(cachedProcessedFiles, item.components.prefix, digits);
                    if (inputSeqNum) setFieldValue(inputSeqNum, nextInfo.nextNumber);

                    updatePreview();
                });

                div.addEventListener("dblclick", () => {
                    // ダブルクリック：クリックしたファイルと「全く同じ連番」をセット (同名・枝番追加用)
                    const seqRaw = parseInt(item.components.seqNum, 10);
                    if (inputSeqNum) setFieldValue(inputSeqNum, isNaN(seqRaw) ? item.components.seqNum : seqRaw);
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

    // ====== 保存処理 (コア) ======
    async function executeSave(isOverwrite = false) {
        try {
            if (!app.documents.length) {
                app.showAlert("保存するドキュメントが開かれていません！");
                return;
            }
            if (!currentFolderEntry) {
                app.showAlert("保存先のフォルダが指定されていません！");
                return;
            }

            const doc = app.activeDocument;
            const finalName = previewFilename ? previewFilename.textContent : "";
            if (!finalName || finalName === "...") {
                app.showAlert("ファイル名が不正です。");
                return;
            }

            // 新規ファイルエントリを作成（あるいは取得）
            const fileEntry = await currentFolderEntry.createEntry(finalName, { overwrite: true });

            // PSDとして保存
            await doc.saveAs.psd(fileEntry, {
                embedColorProfile: true,
                maximizeCompatibility: true
            });

            // 履歴に記憶
            const prefix = inputPrefix ? inputPrefix.value : "";
            const group = inputGroup ? inputGroup.value : "";
            saveHistory(prefix, group);

            // リストを更新
            await updateFileList(currentFolderEntry);

            app.showAlert(`保存が完了しました。\n${finalName}`);
        } catch (e) {
            console.error("保存処理中にエラー", e);
            app.showAlert("保存に失敗しました。\n" + e.message);
        }
    }

    if (btnCancel) {
        btnCancel.addEventListener("click", () => {
            document.getElementById("main-dialog").close();
        });
    }
    if (btnOk) {
        btnOk.addEventListener("click", () => {
            executeSave(false);
        });
    }
    if (btnOverwrite) {
        btnOverwrite.addEventListener("click", () => {
            executeSave(true); // TODO: 必要に応じて上書き時の警告ロジックなどを分岐
        });
    }
});
