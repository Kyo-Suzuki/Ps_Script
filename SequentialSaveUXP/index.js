const { entrypoints } = require("uxp");
const { app } = require("photoshop");
const psCore = require("photoshop").core;

// =====================================================================
// [追加：共通関数] Photoshop バージョン比較 (#29)
// =====================================================================
const isPhotoshopAtLeast = (major, minor) => {
    try {
        const photoshop = require("photoshop");
        if (!photoshop || !photoshop.app || typeof photoshop.app.version !== "string") return false;
        const version = photoshop.app.version.split(" ")[0]; // ビルド情報を除外
        const vArr = version.split(".").map(s => parseInt(s, 10));
        if (vArr[0] > major) return true;
        if (vArr[0] === major && vArr[1] >= minor) return true;
    } catch (e) {
        console.error("Version Check Error:", e);
    }
    return false;
};
const { batchPlay, recordAction } = require("photoshop").action;
const uxp = require("uxp");
const fs = uxp.storage.localFileSystem;
const { extractComponents, performThreeStageSort, getNextSequentialInfo } = require("./logic.js");

// =====================================================================
// [定数] 履歴および設定用のキー
// =====================================================================
const HISTORY_KEY_PREFIX = "seqSave_prefixHistory";
const HISTORY_KEY_GROUP = "seqSave_groupHistory";
const SETTINGS_KEY_SEPARATOR = "seqSave_settings_separator";
const SETTINGS_KEY_DIGITS = "seqSave_settings_digits";
const LAST_FOLDER_TOKEN_KEY = "seqSave_lastFolderToken";

// =====================================================================
// [確定レシピ] UXP エントリーポイントのセットアップ
// グローバル関数として登録し、アクション記録エンジンから見えるようにします。
// =====================================================================

async function openDialog(executionContext, descriptor) {
    console.log("[ENTRY] openDialog command invoked.");

    // アクション記録 (録画ボタンがONの時にのみ記録される)
    try {
        await recordAction({
            name: "Sequential Save Dialog",
            methodName: "openDialog"
        }, {});
    } catch (e) {
        // 録画中でない場合はエラーになりますが無視します
    }

    try {
        // DOMの取得
        const dialog = document.getElementById("main-dialog");
        if (!dialog) {
            console.error("[ENTRY] Critical: 'main-dialog' not found in DOM.");
            app.showAlert("エラー：ダイアログが見つかりません。パネルが正しく読み込まれていない可能性があります。");
            return;
        }

        // ファイルリストの表示をクリアしてから表示（ダミー残存防止）
        const fileList = document.getElementById("file-list");
        if (fileList) fileList.innerHTML = "";

        // 初期化関数の呼び出し
        if (typeof window.triggerInitialSetup === "function") {
            await window.triggerInitialSetup();
        }

        // モーダル表示
        const resultPromise = dialog.showModal();

        /**
         * [UXP標準：成功判定付き追跡フォーカス]
         * 画面描画のズレを克服するため、ターゲットがアクティブになるまで
         * 短い間隔でフォーカスを試みます。成功した瞬間に停止するため非常にスマートです。
         */
        const target = document.getElementById("input-group");
        if (target) {
            const startTime = Date.now();
            const focusInterval = setInterval(() => {
                target.focus();
                if (target.select) target.select();

                const elapsed = Date.now() - startTime;
                // 成功判定: ターゲットがアクティブ要素になった or 700ms経過で停止
                if (document.activeElement === target || elapsed > 700) {
                    clearInterval(focusInterval);
                    console.log(`[ENTRY] Focus finalized in ${elapsed}ms`);
                }
            }, 30);
        }

        const result = await resultPromise;
        console.log("[ENTRY] Global dialog closed. Result:", result);

        if (result === "save") {
            // ダイアログの完全消滅を待機（Photoshop UIの解放）
            await new Promise(r => setTimeout(r, 150));
            // async function doSaveAfterDialog を安全に呼び出し
            if (typeof doSaveAfterDialog === "function") {
                await doSaveAfterDialog();
            }
        }
    } catch (err) {
        console.error("[ENTRY] Fatal error during openDialog invocation:", err);
    }
}

// グローバルスコープ(window)に登録（再生エンジンが文字列で関数を探せるようにする）
window.openDialog = openDialog;

entrypoints.setup({
    commands: {
        // マニフェストのIDと同じ名前で関数を指定
        openDialog: openDialog
    }
});

// ====== ダイアログ外での保存処理（グローバル） ======
// dialog.showModal() 中は Photoshop の保存コマンドがブロックされるため、
// ダイアログを閉じた後に実行する必要がある
let pendingSave = null; // { folderEntry, fileName, prefix, group }

async function doSaveAfterDialog() {
    let { folderEntry, fileName, prefix, group, additionalFolderEntry } = pendingSave;
    pendingSave = null;

    // # 追加保存先の同一チェック
    if (additionalFolderEntry) {
        if (additionalFolderEntry.nativePath === folderEntry.nativePath) {
            app.showAlert("保存先のディレクトリがメインの保存先と同じです。追加保存はスキップされます。");
            additionalFolderEntry = null;
        }
    }

    try {
        console.log("[SAVE] Starting save (post-dialog) for:", fileName);

        if (!app.documents.length) {
            app.showAlert("保存するドキュメントが開かれていません！");
            return;
        }

        const fileEntry = await folderEntry.createFile(fileName, { overwrite: true });
        console.log("[SAVE] File entry created:", fileEntry.nativePath);

        const token = await fs.createSessionToken(fileEntry);
        console.log("[SAVE] Session token created");

        await psCore.executeAsModal(async () => {
            // 1回目の保存（メイン）
            await batchPlay(
                [
                    {
                        "_obj": "save",
                        "as": {
                            "_obj": "photoshop35Format",
                            "maximizeCompatibility": true
                        },
                        "in": {
                            "_path": token,
                            "_kind": "local"
                        },
                        "lowerCase": true,
                        "_options": {
                            "dialogOptions": "dontDisplay"
                        }
                    }
                ],
                {}
            );

            // 2回目の保存（追加保存先）があれば実行
            if (additionalFolderEntry) {
                try {
                    console.log("[SAVE] Saving to additional folder (reverting to batchPlay)...");
                    const addFileEntry = await additionalFolderEntry.createFile(fileName, { overwrite: true });
                    const addToken = await fs.createSessionToken(addFileEntry);
                    await batchPlay(
                        [
                            {
                                "_obj": "save",
                                "as": {
                                    "_obj": "photoshop35Format",
                                    "maximizeCompatibility": true
                                },
                                "in": {
                                    "_path": addToken,
                                    "_kind": "local"
                                },
                                "copy": true, // コピーとして保存し、メインドキュメントの場所を維持
                                "lowerCase": true,
                                "_options": {
                                    "dialogOptions": "dontDisplay"
                                }
                            }
                        ],
                        {}
                    );
                    console.log("[SAVE] Additional save finished successfully.");
                } catch (e) {
                    console.error("[SAVE] Additional save failed:", e);
                }
            }
        }, { commandName: "Sequential Save" });

        console.log("[SAVE] All save processes finished successfully!");

        // 履歴に記憶 (localStorage)
        try {
            if (prefix && typeof prefix === "string" && prefix.trim() !== "") {
                const p = prefix.trim();
                let prefixes = JSON.parse(localStorage.getItem(HISTORY_KEY_PREFIX) || "[]");
                prefixes = prefixes.filter(item => String(item).trim() !== p);
                prefixes.unshift(p);
                if (prefixes.length > 10) prefixes.pop();
                localStorage.setItem(HISTORY_KEY_PREFIX, JSON.stringify(prefixes));
            }
            if (group && typeof group === "string" && group.trim() !== "") {
                const g = group.trim();
                let groups = JSON.parse(localStorage.getItem(HISTORY_KEY_GROUP) || "[]");
                groups = groups.filter(item => String(item).trim() !== g);
                groups.unshift(g);
                if (groups.length > 10) groups.pop();
                localStorage.setItem(HISTORY_KEY_GROUP, JSON.stringify(groups));
            }
        } catch (e) {
            console.warn("[SAVE] History save error", e);
        }

    } catch (e) {
        console.error("[SAVE] Error:", e);
        app.showAlert("保存に失敗しました。\n" + e.message);
    }
}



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

    // 確認ダイアログ用
    const confirmDialog = document.getElementById("confirm-dialog");
    const confirmMsg = document.getElementById("confirm-msg");
    const btnConfirmYes = document.getElementById("btn-confirm-yes");
    const btnConfirmNo = document.getElementById("btn-confirm-no");

    // リネームダイアログ用
    const renameDialog = document.getElementById("rename-dialog");
    const inputRename = document.getElementById("input-rename");
    const btnRenameOk = document.getElementById("btn-rename-ok");
    const btnRenameCancel = document.getElementById("btn-rename-cancel");

    // ====== ダイアログ共通制御 (最前面のダイアログを特定) ======
    const getActiveDialog = () => {
        const dialogs = [
            document.getElementById("rename-dialog"),
            document.getElementById("confirm-dialog"),
            document.getElementById("main-dialog")
        ];
        // .open が true かつ、DOM上で存在し表示されているものを優先順（前面順）で返す
        return dialogs.find(d => d && d.open);
    };

    document.addEventListener("keydown", (e) => {
        const activeDialog = getActiveDialog();
        if (!activeDialog) return;

        // Escapeキー：ダイアログを閉じる
        if (e.key === "Escape") {
            // main-dialog はキャンセルボタンと同じ挙動
            if (activeDialog.id === "main-dialog") {
                btnCancel.click();
            } else {
                activeDialog.close("cancel");
            }
            return;
        }

        // Enterキー：各ダイアログの「肯定」ボタンをクリック
        if (e.key === "Enter") {
            // ボタン自体にフォーカスがある場合は、ブラウザのデフォルト挙動（そのボタンの発火）を優先するため何もしない
            if (["SP-BUTTON", "BUTTON"].includes(e.target.tagName)) {
                return;
            }

            e.preventDefault();
            e.stopPropagation();

            if (activeDialog.id === "rename-dialog") {
                btnRenameOk.click();
            } else if (activeDialog.id === "confirm-dialog") {
                btnConfirmYes.click();
            } else if (activeDialog.id === "main-dialog") {
                btnOk.click();
            }
        }
    });

    // ====== #14 リスト表示中の上下キーナビゲーション ======
    const fileListContainerEl = document.getElementById("file-list-container");
    if (fileListContainerEl) {
        fileListContainerEl.addEventListener("keydown", (e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
                e.preventDefault();
                e.stopPropagation();

                const fileListEl = document.getElementById("file-list");
                if (!fileListEl) return;
                const items = Array.from(fileListEl.querySelectorAll(".file-item"));
                if (!items.length) return;

                let currentIndex = items.findIndex(item => item.classList.contains("selected"));

                if (e.key === "ArrowDown") {
                    // 下限：最後尾なら止める。未選択なら先頭へ。
                    currentIndex = (currentIndex < items.length - 1) ? currentIndex + 1 : items.length - 1;
                    if (currentIndex < 0) currentIndex = 0;
                } else if (e.key === "ArrowUp") {
                    // 上限：先頭なら止める。未選択なら先頭へ。
                    currentIndex = (currentIndex > 0) ? currentIndex - 1 : 0;
                } else if (e.key === "Home") {
                    currentIndex = 0;
                } else if (e.key === "End") {
                    currentIndex = items.length - 1;
                }

                // 疑似クリック
                items[currentIndex].click();

                // 画面外の場合はスクロールして見えるようにする
                items[currentIndex].scrollIntoView({ block: "nearest" });
            }
        });
    }

    /**
     * UXPにはwindow.confirmがないため、自作ダイアログで確認
     * @param {string} msg 
     * @returns {Promise<boolean>}
     */
    async function showConfirmDialog(msg) {
        return new Promise((resolve) => {
            confirmMsg.textContent = msg;

            const handleYes = () => {
                cleanup();
                confirmDialog.close();
                setTimeout(() => resolve(true), 150);
            };
            const handleNo = () => {
                cleanup();
                confirmDialog.close();
                setTimeout(() => resolve(false), 150);
            };
            const cleanup = () => {
                btnConfirmYes.removeEventListener("click", handleYes);
                btnConfirmNo.removeEventListener("click", handleNo);
                confirmDialog.removeEventListener("close", handleNo);
            };

            btnConfirmYes.addEventListener("click", handleYes);
            btnConfirmNo.addEventListener("click", handleNo);
            confirmDialog.addEventListener("close", handleNo, { once: true });

            confirmDialog.showModal();
            // はいボタンにフォーカスを当てる
            setTimeout(() => btnConfirmYes.focus(), 50);
        });
    }

    /**
     * リネーム用のカスタムダイアログを表示
     * @param {string} initialValue 
     * @returns {Promise<string|null>} 新しい名前（拡張子なし）、キャンセル時はnull
     */
    async function showRenameDialog(initialValue) {
        return new Promise((resolve) => {
            if (inputRename) setFieldValue(inputRename, initialValue);

            const handleOk = () => {
                const val = inputRename.value;
                cleanup();
                renameDialog.close();
                setTimeout(() => resolve(val), 150);
            };
            const handleCancel = () => {
                cleanup();
                renameDialog.close();
                setTimeout(() => resolve(null), 150);
            };
            const cleanup = () => {
                btnRenameOk.removeEventListener("click", handleOk);
                btnRenameCancel.removeEventListener("click", handleCancel);
            };

            btnRenameOk.addEventListener("click", handleOk);
            btnRenameCancel.addEventListener("click", handleCancel);

            renameDialog.showModal();
            // フォーカスと全選択
            setTimeout(() => {
                if (inputRename) {
                    inputRename.focus();
                    if (inputRename.select) inputRename.select();
                }
            }, 50);
        });
    }

    // パース済みファイルキャッシュと状態管理
    let cachedProcessedFiles = [];
    let currentFolderEntry = null;
    let isSortDescending = true; // デフォルトは降順
    let lastClickedItem = null; // #15追跡用
    let isDblClickMode = false; // #15追跡用
    let selectedFileItemEl = null; // #23パフォーマンス改善用

    // ====== 桁数取得（ネイティブselect） ======
    const getDigits = () => {
        const val = parseInt(getSelectValue(dropdownDigits, "4"), 10);
        return isNaN(val) ? 4 : val;
    };

    // ====== プレビュー更新 ======
    const updatePreview = () => {
        if (previewFilename) {
            previewFilename.style.color = "#4DA1FF"; // 常に正常時の色 (#20)
        }

        // 各フィールドの値を取得。invalidフラグが立っている場合は空文字として扱う (#20)
        const getFieldValue = (el) => {
            if (!el) return "";
            return el.invalid ? "" : (el.value || "");
        };

        const prefix = String(getFieldValue(inputPrefix));
        let rawSeq = String(getFieldValue(inputSeqNum));

        // プレビューのみゼロパディング（入力欄は触らない）
        let paddedSeq = rawSeq;
        if (rawSeq !== "") {
            const numVal = parseInt(rawSeq, 10);
            if (!isNaN(numVal)) {
                const digits = getDigits();
                const finalDigits = Math.max(digits, String(numVal).length);
                paddedSeq = (Array(finalDigits + 1).join("0") + numVal).slice(-finalDigits);
            }
        }

        const groupVal = getFieldValue(inputGroup);
        const group = groupVal ? "_" + groupVal : "";

        let branch = "";
        const branchVal = getFieldValue(inputBranch);
        if (branchVal && dropdownSeparator) {
            let sepVal = getSelectValue(dropdownSeparator, "_");
            const actualSep = sepVal === "none" ? "" : sepVal;
            // #2 枝番部分のみ強調
            branch = `<span style="font-weight: bold; color: #FFD700;">${actualSep}${branchVal}</span>`;
        }

        if (previewFilename) {
            previewFilename.innerHTML = `${prefix}${paddedSeq}${group}${branch}.psd`;
        }

        // #6 同一接頭辞ファイル数のカウント更新
        const prefixCountEl = document.getElementById("text-prefix-count");
        if (prefixCountEl) {
            const count = cachedProcessedFiles.filter(item => item.components.prefix === prefix).length;
            prefixCountEl.textContent = `同一接頭辞ファイル数: ${count}`;
        }
    };

    // ====== アクティブドキュメントから自動フィル (#1) ======
    const autoFillFromActiveDoc = () => {
        if (!app.activeDocument) return;
        const comps = extractComponents(app.activeDocument.name);
        if (inputPrefix) setFieldValue(inputPrefix, comps.prefix);

        // 連番は生数字（パディングなし）をセット
        if (inputSeqNum) {
            const seqRaw = parseInt(comps.seqNum, 10);
            setFieldValue(inputSeqNum, isNaN(seqRaw) ? comps.seqNum : seqRaw);
        }

        if (dropdownDigits && comps.seqNum !== "") {
            dropdownDigits.value = String(comps.seqNum.length);
        }
        if (checkAuto) checkAuto.checked = false; // 手動モードへ (#5)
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
            if (prefix && typeof prefix === "string" && prefix.trim() !== "") {
                const p = prefix.trim();
                let prefixes = JSON.parse(localStorage.getItem(HISTORY_KEY_PREFIX) || "[]");
                prefixes = prefixes.filter(item => String(item).trim() !== p);
                prefixes.unshift(p);
                if (prefixes.length > 10) prefixes.pop();
                localStorage.setItem(HISTORY_KEY_PREFIX, JSON.stringify(prefixes));
            }
            if (group && typeof group === "string" && group.trim() !== "") {
                const g = group.trim();
                let groups = JSON.parse(localStorage.getItem(HISTORY_KEY_GROUP) || "[]");
                groups = groups.filter(item => String(item).trim() !== g);
                groups.unshift(g);
                if (groups.length > 10) groups.pop();
                localStorage.setItem(HISTORY_KEY_GROUP, JSON.stringify(groups));
            }
            // 設定値の保存
            if (dropdownDigits) localStorage.setItem(SETTINGS_KEY_DIGITS, dropdownDigits.value);
            if (dropdownSeparator) localStorage.setItem(SETTINGS_KEY_SEPARATOR, dropdownSeparator.value);

            loadHistory();
        } catch (e) {
            console.error("履歴の保存エラー", e);
        }
    };

    // 履歴ドロップダウン変化時
    if (dropdownPrefixHistory) {
        dropdownPrefixHistory.addEventListener("change", () => {
            const val = dropdownPrefixHistory.value;
            if (val && inputPrefix) {
                setFieldValue(inputPrefix, val);
                autoFillSequence();
                updatePreview();
            }
        });
    }
    if (dropdownGroupHistory) {
        dropdownGroupHistory.addEventListener("change", () => {
            const val = dropdownGroupHistory.value;
            if (val && inputGroup) {
                setFieldValue(inputGroup, val);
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
        btnClearHistory.addEventListener("click", async () => {
            const res = await showConfirmDialog("履歴とすべての設定情報を消去しますか？");
            if (!res) return;
            localStorage.removeItem(HISTORY_KEY_PREFIX);
            localStorage.removeItem(HISTORY_KEY_GROUP);
            localStorage.removeItem(SETTINGS_KEY_SEPARATOR);
            localStorage.removeItem(SETTINGS_KEY_DIGITS);
            localStorage.removeItem("seqSave_lastFolder"); // #7フォールバック用
            localStorage.removeItem("seqSave_lastFolderToken"); // #31対応

            // #31: メモリ上の状態とUIもリセット
            currentFolderEntry = null;
            if (folderPathInput) setFieldValue(folderPathInput, "");
            if (inputPrefix) setFieldValue(inputPrefix, "");
            if (inputSeqNum) setFieldValue(inputSeqNum, "");
            if (inputGroup) setFieldValue(inputGroup, "");
            if (inputBranch) setFieldValue(inputBranch, "");
            const fileListEl = document.getElementById("file-list");
            if (fileListEl) fileListEl.innerHTML = "";
            selectedFileItemEl = null;
            lastClickedItem = null;

            loadHistory();
            updateSyncButtonStatus(); // #36
            app.showAlert("全ての設定と履歴を消去しました。");
        });
    }

    // ====== イベントリスナー ======
    function validateFields() {
        // Photoshop 26.8以上であれば '#' を正式な文字として扱う (#29)
        const invalidChars = isPhotoshopAtLeast(26, 8) ? /[\/\\:*?"<>|]/ : /[#\/\\:*?"<>|]/;
        let allValid = true;

        [inputPrefix, inputSeqNum, inputGroup, inputBranch].forEach(el => {
            if (!el) return;
            let isInvalid = false;

            // 文字バリデーション (#20)
            if (invalidChars.test(el.value)) {
                isInvalid = true;
            }

            // 連番の数字バリデーション (#20)
            if (el === inputSeqNum) {
                // 数字のみ(連番として妥当)かチェック。空文字は許容。
                if (el.value !== "" && !/^\d+$/.test(el.value)) {
                    isInvalid = true;
                }
            }

            if (isInvalid) {
                el.invalid = true; // #30 プレビューへの反映抑制のため復活
                el.style.borderColor = "red";
                el.style.backgroundColor = "rgba(255,0,0,0.1)";
                allValid = false;
            } else {
                el.invalid = false;
                el.style.borderColor = "";
                el.style.backgroundColor = "";
            }
        });
        return allValid;
    }

    if (inputPrefix) {
        inputPrefix.addEventListener("input", () => { validateFields(); autoFillSequence(); updatePreview(); });
    }
    if (inputSeqNum) {
        inputSeqNum.addEventListener("input", () => {
            if (checkAuto) checkAuto.checked = false; // #5 手動入力で自動チェックを外す
            validateFields();
            updatePreview();
        });
    }
    if (inputGroup) {
        inputGroup.addEventListener("input", () => { validateFields(); updatePreview(); });
    }
    if (inputBranch) {
        inputBranch.addEventListener("input", () => {
            if (inputBranch.value === "") {
                // #33 ダブルクリック中の「枝番空」発生、または自動チェックOFF時は何もしない
                if (isDblClickMode || (checkAuto && !checkAuto.checked)) {
                    validateFields();
                    updatePreview();
                    return;
                }

                // 自動チェックON時：枝番を消したときの復旧処理
                if (lastClickedItem) {
                    // リストでファイルを選択中の場合：選択ファイルの接頭辞 + 次の最大連番をセット
                    if (inputPrefix) setFieldValue(inputPrefix, lastClickedItem.components.prefix);
                    if (inputGroup) setFieldValue(inputGroup, lastClickedItem.components.group);
                } else if (app.activeDocument) {
                    // 未選択の場合：現在のドキュメント基準に戻す
                    const comps = extractComponents(app.activeDocument.name);
                    if (inputPrefix) setFieldValue(inputPrefix, comps.prefix);
                    if (inputGroup) setFieldValue(inputGroup, "");
                }

                autoFillSequence();
            } else {
                // #33 枝番入力時：自動チェックONの場合のみ、現在ドキュメントの情報で上書きする。OFFなら変更なし。
                if (checkAuto && checkAuto.checked) {
                    if (app.activeDocument) {
                        const comps = extractComponents(app.activeDocument.name);
                        if (inputPrefix) setFieldValue(inputPrefix, comps.prefix);
                        // 連番は生数字をセット（自動判定解除用ロジックなしの直接セット）
                        if (inputSeqNum) {
                            const seqRaw = parseInt(comps.seqNum, 10);
                            setFieldValue(inputSeqNum, isNaN(seqRaw) ? comps.seqNum : seqRaw);
                        }
                        if (dropdownDigits && comps.seqNum !== "") {
                            dropdownDigits.value = String(comps.seqNum.length);
                        }
                    }
                }
            }
            validateFields();
            updatePreview();
        });
    }
    // ネイティブ select は change イベントが確実に発火する
    if (dropdownSeparator) {
        dropdownSeparator.addEventListener("change", () => {
            // 手動変更時は保存 (#12)
            localStorage.setItem(SETTINGS_KEY_SEPARATOR, dropdownSeparator.value);
            updatePreview();
        });
    }
    if (dropdownDigits) {
        dropdownDigits.addEventListener("change", () => {
            // 手動変更時は保存 (#8)
            localStorage.setItem(SETTINGS_KEY_DIGITS, dropdownDigits.value);
            autoFillSequence();
            updatePreview();
        });
    }
    if (checkAuto) {
        checkAuto.addEventListener("change", () => { autoFillSequence(); updatePreview(); });
    }

    // ====== [追加：新規 #36] 「現在のフォルダへ」ボタンの状態更新 ======
    const updateSyncButtonStatus = () => {
        if (!btnCurrentFolder || !app.activeDocument || !currentFolderEntry) {
            if (btnCurrentFolder) btnCurrentFolder.disabled = false;
            return;
        }
        try {
            const dPath = app.activeDocument.path;
            if (!dPath) { btnCurrentFolder.disabled = false; return; }
            const sep = dPath.indexOf("/") > -1 ? "/" : "\\";
            const docFolderPath = dPath.substring(0, dPath.lastIndexOf(sep));

            // パスの末尾のスラッシュ等を除去して比較 (OS不問)
            const normalize = p => p.replace(/[\\\/]$/, "");
            const normalizedDocPath = normalize(docFolderPath);
            const normalizedCurrentPath = normalize(currentFolderEntry.nativePath);

            // 一致していればボタンを無効化
            btnCurrentFolder.disabled = (normalizedDocPath === normalizedCurrentPath);
        } catch (e) {
            btnCurrentFolder.disabled = false;
        }
    };

    // 再表示時などに外部から初期化するための関数をグローバルに登録
    window.triggerInitialSetup = async () => {
        // [ADD] 入力欄を消去 (#13)
        // 一旦空にしてから、適切な初期値を割り当てる
        if (inputPrefix) setFieldValue(inputPrefix, "");
        if (inputSeqNum) setFieldValue(inputSeqNum, "");
        if (inputGroup) setFieldValue(inputGroup, "");
        if (inputBranch) setFieldValue(inputBranch, "");
        if (checkAuto) checkAuto.checked = true; // デフォルトは自動に戻す

        validateFields(); // 初期化時にバリデーション状態もリセット

        // [ADD] ドキュメント名を控えめに表示 (#19)
        const docNameEl = document.getElementById("current-doc-name");

        // #8 初期桁数・区切り文字の決定ロジック
        let initialDigits = localStorage.getItem(SETTINGS_KEY_DIGITS) || "4";
        const savedSep = localStorage.getItem(SETTINGS_KEY_SEPARATOR) || "_";
        if (dropdownSeparator) dropdownSeparator.value = savedSep;

        let initialPrefix = "";
        let initialGroup = ""; // #26
        let prefixInitialized = false; // #1 空の接頭辞かどうかを区別するフラグ

        if (docNameEl) {
            try {
                if (app.activeDocument) {
                    // #28 ドキュメント名の後にフォルダパスのみを併記（ファイル名を除去）
                    let docFolderPath = "";
                    if (app.activeDocument.path) {
                        const dPath = app.activeDocument.path;
                        const isWin = dPath.indexOf("\\") > -1;
                        const sep = isWin ? "\\" : "/";
                        docFolderPath = dPath.substring(0, dPath.lastIndexOf(sep));
                    }
                    docNameEl.textContent = app.activeDocument.name + (docFolderPath ? " (" + docFolderPath + ")" : "");

                    // #8 アクティブドキュメントの連番から桁数を優先判定
                    const comps = extractComponents(app.activeDocument.name);

                    // ドキュメントの情報が取れた場合は、たとえ空("")でもそれを正とする
                    initialPrefix = comps.prefix;
                    initialGroup = comps.group; // #26
                    prefixInitialized = true;

                    if (comps.seqNum !== "") {
                        initialDigits = String(comps.seqNum.length);
                    }
                } else {
                    docNameEl.textContent = "ドキュメントが開かれていません";
                }
            } catch (e) {
                docNameEl.textContent = "ドキュメントが開かれていません";
            }
        }

        // #7 スクリプト起動時のカレントフォルダの設定
        if (!currentFolderEntry) {
            try {
                // localStorage に保持した永続トークンからの復元を試みる
                const token = localStorage.getItem("seqSave_lastFolderToken");
                if (token) {
                    const folder = await fs.getEntryForPersistentToken(token);
                    if (folder && folder.isFolder) currentFolderEntry = folder;
                }
            } catch (e) { }

            // トークンが無い・失敗した場合は、アクティブドキュメントのパスからの復旧を試みる
            if (!currentFolderEntry && app.activeDocument && app.activeDocument.path) {
                try {
                    const docPath = app.activeDocument.path;
                    const isWin = docPath.indexOf("\\") > -1;
                    const sep = isWin ? "\\" : "/";
                    const folderPath = docPath.substring(0, docPath.lastIndexOf(sep));
                    const folder = await fs.getEntryWithUrl(folderPath);
                    if (folder && folder.isFolder) currentFolderEntry = folder;
                } catch (e) { }
            }
        }

        // #32 保存先フォルダとドキュメントフォルダが異なる場合は、情報の初期セットは履歴値を優先する
        if (prefixInitialized && app.activeDocument && app.activeDocument.path && currentFolderEntry) {
            try {
                const docPath = app.activeDocument.path;
                const isWin = docPath.indexOf("\\") > -1;
                const sep = isWin ? "\\" : "/";
                const docFolderPath = docPath.substring(0, docPath.lastIndexOf(sep));
                if (docFolderPath !== currentFolderEntry.nativePath) {
                    // フォルダ不一致のため履歴優先に倒す
                    prefixInitialized = false;
                }
            } catch (e) { }
        }

        // アクティブドキュメントが見つからなかった、またはフォルダ不一致の場合に履歴から復元する
        if (!prefixInitialized) {
            try {
                const historyStr = localStorage.getItem(HISTORY_KEY_PREFIX);
                if (historyStr) {
                    const historyArr = JSON.parse(historyStr);
                    if (historyArr && historyArr.length > 0) {
                        initialPrefix = historyArr[0];

                        // #32 桁数も履歴から復元
                        initialDigits = localStorage.getItem(SETTINGS_KEY_DIGITS) || initialDigits;
                    }
                }
            } catch (e) { }
        }

        // 接頭辞をセット (空文字であってもそれを状態として扱う)
        if (inputPrefix) setFieldValue(inputPrefix, initialPrefix);
        if (inputGroup && initialGroup) setFieldValue(inputGroup, initialGroup); // #26

        // #8 判定した桁数をUIに反映
        if (dropdownDigits) dropdownDigits.value = initialDigits;

        // 現在のフォルダが設定されている場合はリストを更新
        if (currentFolderEntry) {
            if (folderPathInput) setFieldValue(folderPathInput, currentFolderEntry.nativePath);
            await updateFileList(currentFolderEntry);
        }
        updateSyncButtonStatus(); // #36

        loadHistory();
        autoFillSequence();
        updatePreview();

        // [ADD] ダイアログを開いた際に確実にフォーカスを当てる
        setTimeout(() => {
            const groupInput = document.getElementById("input-group");
            if (groupInput) groupInput.focus();
        }, 50);
    };

    // 初期化：描画待ち＆履歴読み込み
    setTimeout(async () => {
        loadHistory();
        await window.triggerInitialSetup();
    }, 50);

    const checkAdditional = document.getElementById("check-additional");
    const additionalFolderPath = document.getElementById("additional-folder-path");
    const btnBrowseAdditional = document.getElementById("btn-browse-additional");

    // ====== 追加保存先の制御 ======
    if (checkAdditional) {
        checkAdditional.addEventListener("change", () => {
            const isChecked = checkAdditional.checked;
            if (additionalFolderPath) additionalFolderPath.disabled = !isChecked;
            if (btnBrowseAdditional) btnBrowseAdditional.disabled = !isChecked;
        });
    }
    if (btnBrowseAdditional) {
        btnBrowseAdditional.addEventListener("click", async () => {
            try {
                const folder = await fs.getFolder();
                if (!folder) return;
                // 後続の保存処理で使えるように、Entryをグローバルあるいはカスタムデータに保持したいが
                // 現状はパス表示のみ。保存時にここからEntryを再取得するか、保持しておく必要がある。
                // 安全のため、ここでも currentAdditionalFolderEntry のような変数を持たせる。
                window.currentAdditionalFolderEntry = folder;
                if (additionalFolderPath) setFieldValue(additionalFolderPath, folder.nativePath);
            } catch (err) {
                app.showAlert("フォルダ選択エラー: " + err);
            }
        });
    }

    // ====== 参照ボタン ======
    if (btnBrowse) {
        btnBrowse.addEventListener("click", async () => {
            try {
                const folder = await fs.getFolder();
                if (!folder) return;
                currentFolderEntry = folder;
                if (folderPathInput) setFieldValue(folderPathInput, folder.nativePath);
                await updateFileList(folder);
                updateSyncButtonStatus(); // #36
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
                    updateSyncButtonStatus(); // #36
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
                        updateSyncButtonStatus(); // #36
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

    // ====== リネームボタン ======
    if (btnRename) {
        btnRename.addEventListener("click", async () => {
            const selectedItem = document.querySelector(".file-item.selected");
            if (!selectedItem) {
                app.showAlert("リネームするファイルを選択してください。");
                return;
            }

            const oldName = selectedItem.textContent;
            const oldNameNoExt = oldName.replace(/\.psd$/i, "");

            // ファイルオブジェクトの取得（cachedProcessedFilesから探す）
            const targetInfo = cachedProcessedFiles.find(f => f.name === oldName);
            if (!targetInfo || !targetInfo.file) {
                app.showAlert("ファイルの参照が見つかりません。");
                return;
            }

            const newNameNoExt = await showRenameDialog(oldNameNoExt);
            if (newNameNoExt === null || newNameNoExt.trim() === "" || newNameNoExt === oldNameNoExt) return;

            const newName = newNameNoExt.trim() + ".psd";

            // 重複チェック (自分自身の大文字小文字違いのみの場合は除外)
            const isNameTakenByOthers = cachedProcessedFiles.some(f =>
                f.name.toLowerCase() === newName.toLowerCase() &&
                f.name.toLowerCase() !== oldName.toLowerCase()
            );

            if (isNameTakenByOthers) {
                app.showAlert(`リネーム失敗: "${newName}" は既に別のファイルとして存在します。`);
                return;
            }

            try {
                // UXP互換性の高い moveTo を使用してリネームを実現
                // 自分自身のケース変更なら確実に上書き動作を許可する
                const isCaseOnlyChange = oldName.toLowerCase() === newName.toLowerCase();
                await targetInfo.file.moveTo(currentFolderEntry, {
                    newName: newName,
                    overwrite: isCaseOnlyChange
                });
                console.log(`[RENAME] Success (via moveTo): ${oldName} -> ${newName}`);

                // リスト更新
                if (currentFolderEntry) await updateFileList(currentFolderEntry);
            } catch (err) {
                // [救済措置] OSやUXPの不具合で「既に存在する」とエラーを出しつつ、実際にはリネームに成功している場合がある
                try {
                    await new Promise(r => setTimeout(r, 300)); // ファイルシステムの反映を少し待つ
                    const checkEntry = await currentFolderEntry.getEntry(newName);
                    if (checkEntry) {
                        console.log("[RENAME] Recovered: Error reported but file exists with new name.");
                        if (currentFolderEntry) await updateFileList(currentFolderEntry);
                        return; // 成功とみなして終了
                    }
                } catch (e) { }

                app.showAlert("リネームに失敗しました。同名のファイルが既にあるか、アクセス権限の問題があります。\n" + err.message);
            }
        });
    }

    // ====== 削除ボタン ======
    if (btnDelete) {
        btnDelete.addEventListener("click", async () => {
            const selectedItem = document.querySelector(".file-item.selected");
            if (!selectedItem) {
                app.showAlert("削除するファイルを選択してください。");
                return;
            }

            const fileName = selectedItem.textContent;
            const targetInfo = cachedProcessedFiles.find(f => f.name === fileName);
            if (!targetInfo || !targetInfo.file) {
                app.showAlert("ファイルの参照が見つかりません。");
                return;
            }

            const res = await showConfirmDialog(`ファイル "${fileName}" を削除しますか？\nこの操作は元に戻せません。`);
            if (!res) return;

            try {
                // UXP API での削除
                await targetInfo.file.delete();
                console.log(`[DELETE] Success: ${fileName}`);

                // リスト更新
                if (currentFolderEntry) await updateFileList(currentFolderEntry);
            } catch (err) {
                app.showAlert("削除に失敗しました。\n" + err.message);
            }
        });
    }

    // ====== ファイルリスト更新 ======
    async function updateFileList(folder) {
        try {
            // #7 フォルダを正常に開いたタイミングでトークンを永続化保存
            try {
                const token = await fs.createPersistentToken(folder);
                localStorage.setItem("seqSave_lastFolderToken", token);
            } catch (e) { }

            // #9 読み込み中表示
            const fileListEl = document.getElementById("file-list");
            if (fileListEl) {
                fileListEl.innerHTML = `<div class="file-item" style="color: #ccc; padding: 10px; cursor: default; background: transparent;">読み込み中...</div>`;
            }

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

            if (!fileListEl) return;

            fileListEl.innerHTML = "";
            sortedFiles.forEach(item => {
                const div = document.createElement("div");
                div.className = "file-item";
                div.textContent = item.name;
                div.addEventListener("click", () => {
                    // #15 別のファイルを選択
                    const isSameFile = (lastClickedItem === item);

                    // 同一ファイルかつダブルクリックモード中なら無視（状態維持）
                    if (isDblClickMode && isSameFile) return;

                    isDblClickMode = false;
                    lastClickedItem = item;

                    // #23 パフォーマンス改善：直前の選択要素のみクラスを操作
                    if (selectedFileItemEl) {
                        selectedFileItemEl.classList.remove("selected");
                    }
                    div.classList.add("selected");
                    selectedFileItemEl = div;

                    // 接頭辞とグループをセット
                    if (inputPrefix) setFieldValue(inputPrefix, item.components.prefix);
                    if (inputGroup) setFieldValue(inputGroup, item.components.group); // #27 シングルクリックでグループ名もフィル
                    if (inputBranch) setFieldValue(inputBranch, ""); // シングルクリック時は枝番クリア

                    // #12 区切り文字を保存されている設定値に戻す
                    if (dropdownSeparator) {
                        dropdownSeparator.value = localStorage.getItem(SETTINGS_KEY_SEPARATOR) || "_";
                    }

                    // #4 桁数ドロップダウンの更新
                    if (dropdownDigits && item.components.seqNum !== "") {
                        dropdownDigits.value = String(item.components.seqNum.length);
                    }

                    // シングルクリック：その接頭辞における「次の最大連番」を算出してセット
                    const digits = getDigits();
                    const nextInfo = getNextSequentialInfo(cachedProcessedFiles, item.components.prefix, digits);
                    if (inputSeqNum) setFieldValue(inputSeqNum, nextInfo.nextNumber);

                    // 自動連番をオンにする (JSXの挙動)
                    if (checkAuto) checkAuto.checked = true;

                    updatePreview();
                });

                div.addEventListener("dblclick", () => {
                    isDblClickMode = true; // #15フラグ
                    lastClickedItem = item;

                    // #23 パフォーマンス改善
                    if (selectedFileItemEl) {
                        selectedFileItemEl.classList.remove("selected");
                    }
                    div.classList.add("selected");
                    selectedFileItemEl = div;

                    if (inputPrefix) setFieldValue(inputPrefix, item.components.prefix);
                    const seqRaw = parseInt(item.components.seqNum, 10);
                    if (inputSeqNum) setFieldValue(inputSeqNum, isNaN(seqRaw) ? item.components.seqNum : seqRaw);

                    // #12 枝番・グループ・区切り文字もフィル
                    if (inputGroup) setFieldValue(inputGroup, item.components.group);
                    if (inputBranch) setFieldValue(inputBranch, item.components.branch);

                    if (dropdownSeparator) {
                        // 区切り文字の成分抽出（JSX移植）
                        const rawName = item.name.replace(/\.psd$/i, "");
                        if (item.components.branch !== "") {
                            const idx = rawName.lastIndexOf(item.components.branch);
                            if (idx > 0) {
                                const sep = rawName.charAt(idx - 1);
                                if (sep === "_" || sep === "-") {
                                    dropdownSeparator.value = sep;
                                } else {
                                    dropdownSeparator.value = "none";
                                }
                            }
                        }
                    }

                    // 自動連番をオフにする (JSXの挙動)
                    if (checkAuto) checkAuto.checked = false;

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

            const finalName = previewFilename ? previewFilename.textContent.trim() : "";
            console.log("[SAVE] Starting save process for:", finalName);

            if (!finalName || finalName === "..." || finalName === ".psd") {
                app.showAlert("ファイル名が不正です。");
                return;
            }

            // --- 権限テストのためのダミー作成 ---
            try {
                const testFile = await currentFolderEntry.createFile("uxp_test_write.tmp", { overwrite: true });
                await testFile.write("Permission Test");
                console.log("[SAVE] Permission Test OK: uxp_test_write.tmp created.");
                // テストファイルをすぐ消す
                await testFile.delete();
            } catch (e) {
                console.error("[SAVE] Permission Test Failed.", e);
                app.showAlert("フォルダへの書き込み権限がありません。\n" + e.message);
                return;
            }

            // 保存先ファイルEntryの作成
            const fileEntry = await currentFolderEntry.createFile(finalName, { overwrite: true });
            console.log("[SAVE] Target File Entry created:", fileEntry.nativePath);

            // *** Photoshop UXP モーダルコンテキスト ***
            await psCore.executeAsModal(async (context) => {
                try {
                    console.log("[SAVE-MODAL] Inner process started");

                    // ファイルエントリをセッショントークンに変換（Photoshopがアクセスしやすくするため）
                    const token = await fs.createSessionToken(fileEntry);
                    console.log("[SAVE-MODAL] Session token created");

                    // batchPlay を使った確実な保存実行
                    await batchPlay(
                        [
                            {
                                "_obj": "save",
                                "as": {
                                    "_obj": "photoshopSaveOptions",
                                    "maximizeCompatibility": true
                                },
                                "in": {
                                    "_path": token,
                                    "_kind": "local"
                                },
                                // "saveAsCopy": true, // これが原因で「使用不可」になる場合があるため一度外す
                                "lowerCase": true,
                                "_options": {
                                    "dialogOptions": "dontDisplay"
                                }
                            }
                        ],
                        {}
                    );
                    console.log("[SAVE-MODAL] batchPlay execution finished");
                } catch (innerError) {
                    console.error("[SAVE-MODAL] Inner Error:", innerError);
                    throw innerError;
                }
            }, { commandName: "Sequential Save" });

            try {
                // 保存後にファイルシステムがインデックスを更新するまで少し長めに待機
                await new Promise(resolve => setTimeout(resolve, 800));
                const checkEntry = await currentFolderEntry.getEntry(finalName);
                if (checkEntry) {
                    console.log("[SAVE] SUCCESS! File confirmed on disk:", checkEntry.nativePath);
                }
            } catch (e) {
                console.warn("[SAVE] Detection Failed. Attempting one more refresh...");
                await new Promise(resolve => setTimeout(resolve, 500));
                await updateFileList(currentFolderEntry);
            }

            console.log("[SAVE] Full process finished:", finalName);

            // 履歴に記憶
            const prefix = inputPrefix ? inputPrefix.value : "";
            const group = inputGroup ? inputGroup.value : "";
            saveHistory(prefix, group);

            // リストを更新
            await updateFileList(currentFolderEntry);

        } catch (e) {
            console.error("[SAVE] Fatal Error during save:", e);
            app.showAlert("保存に失敗しました。\n" + e.message);
        }
    }

    if (btnCancel) {
        btnCancel.addEventListener("click", () => {
            document.getElementById("main-dialog").close("cancel");
        });
    }
    if (btnOk) {
        btnOk.addEventListener("click", async (e) => {
            e.preventDefault();

            // バリデーションチェック
            if (!validateFields()) {
                app.showAlert("入力内容にエラーがあります。赤い枠の項目を確認してください。");
                return;
            }

            const finalName = previewFilename ? previewFilename.textContent.trim() : "";
            if (!finalName || finalName === "..." || finalName === ".psd") {
                app.showAlert("ファイル名が不正です。");
                return;
            }
            if (!currentFolderEntry) {
                app.showAlert("保存先のフォルダが指定されていません！");
                return;
            }

            // [ADD] 重複チェックと確認
            const isDuplicate = cachedProcessedFiles.some(f => f.name.toLowerCase() === finalName.toLowerCase());
            if (isDuplicate) {
                // カスタムダイアログで確認
                const res = await showConfirmDialog(`ファイル "${finalName}" は既に存在します。\n上書きしますか？`);
                if (!res) return;
            }

            pendingSave = {
                folderEntry: currentFolderEntry,
                fileName: finalName,
                prefix: inputPrefix ? inputPrefix.value : "",
                group: inputGroup ? inputGroup.value : "",
                additionalFolderEntry: (checkAdditional && checkAdditional.checked) ? window.currentAdditionalFolderEntry : null
            };
            console.log("[OK] pendingSave set, closing dialog with 'save'");
            document.getElementById("main-dialog").close("save");
        });
    }

    if (btnOverwrite) {
        btnOverwrite.addEventListener("click", async (e) => {
            e.preventDefault();

            // バリデーションチェック
            if (!validateFields()) {
                app.showAlert("入力内容にエラーがあります。赤い枠の項目を確認してください。");
                return;
            }

            if (!app.documents.length) {
                app.showAlert("開かれているドキュメントがありません。");
                return;
            }
            if (!currentFolderEntry) {
                app.showAlert("保存先のフォルダが指定されていません。");
                return;
            }

            // [FIX] 開いているドキュメントの「現在の名前」を取得
            const docName = app.activeDocument.name;
            const finalName = docName.toLowerCase().endsWith(".psd") ? docName : docName + ".psd";

            // 重複チェック（既に存在する場合のみ確認）
            const isDuplicate = cachedProcessedFiles.some(f => f.name.toLowerCase() === finalName.toLowerCase());
            if (isDuplicate) {
                const res = await showConfirmDialog(`現在のドキュメント名 "${finalName}" で上書き保存しますか？`);
                if (!res) return;
            }

            pendingSave = {
                folderEntry: currentFolderEntry,
                fileName: finalName,
                prefix: inputPrefix ? inputPrefix.value : "",
                group: inputGroup ? inputGroup.value : "",
                additionalFolderEntry: (checkAdditional && checkAdditional.checked) ? window.currentAdditionalFolderEntry : null
            };
            console.log("[OVERWRITE] pendingSave set, closing dialog with 'save'");
            document.getElementById("main-dialog").close("save");
        });
    }
});
