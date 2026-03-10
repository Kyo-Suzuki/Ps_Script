#target photoshop

/**
 * @version 2025-12-12
 * @description [Ver.317] 一つ上ボタン作成/現在のフォルダ無効化
 * @author SK feat.Gemini
 */

// --- 設定ファイルのパス ---
var SCRIPT_FILE_PATH_RAW = $.fileName; // スクリプトの生のファイルパス文字列を取得
var SCRIPT_FILE_OBJ = new File(SCRIPT_FILE_PATH_RAW); // Fileオブジェクトに変換
var SCRIPT_FOLDER; // スクリプトの親フォルダを格納する変数

// スクリプトの親フォルダを特定し、アクセス可能か確認します。
// アクセスできない場合は一時フォルダを代替とします。
var fatalErrorOccurred = false; // main()でスクリプトを終了させるためのフラグ

if (SCRIPT_FILE_OBJ.parent && SCRIPT_FILE_OBJ.parent.exists) {
    // 親フォルダが有効で存在する場合、それを設定フォルダとする
    SCRIPT_FOLDER = SCRIPT_FILE_OBJ.parent;
} else {
    // スクリプトの親フォルダが特定できない、またはアクセスできない場合のフォールバック処理
    alert("警告: スクリプトの実行パス ('" + SCRIPT_FILE_PATH_RAW + "') から親フォルダを特定できませんでした、またはアクセスできませんでした。\n設定ファイルは一時フォルダに保存されます。\n問題が続く場合は、スクリプトをデスクトップなどの書き込み可能な場所に置いてください。", "パス特定エラー", true);
    SCRIPT_FOLDER = Folder.temp; // システムの一時フォルダを代替として使用

    if (!SCRIPT_FOLDER.exists) {
        // 一時フォルダも存在しない場合、これは致命的な環境問題
        alert("致命的なエラー: 一時フォルダもアクセスできません。スクリプトを終了します。", "エラー", true);
        fatalErrorOccurred = true; // 致命的なエラーが発生したことをマーク
    }
}

// 設定ファイルのフルパスを構築
var SETTINGS_FILE = new File(SCRIPT_FOLDER.fsName + "/settings.json");
var MAX_HISTORY_ITEMS = 10;

// --- グローバルログファイル変数 ---
var LOG_FILE = new File(SCRIPT_FOLDER.fsName + "/photoshop_script_log.txt");
var _logBuffer = []; // ログメッセージを一時的に保持するバッファ
var _fastPathCount = 0; // 高速パスが使用された回数をカウント
var _normalPathCount = 0; // 通常パスが使用された回数をカウント
var _lightSortPathCount = 0; // naturalSortCompareLightで比較が実行された回数をカウント


/**
 * メッセージをログバッファに書き込みます。
 * @param {string} message - ログに書き込むメッセージ
 */
function logMessage(message) {
    var now = new Date();
    // ミリ秒を含むタイムスタンプ形式に変更
    var timestamp = now.toLocaleTimeString('ja-JP', { hour12: false }) + '.' + ('000' + now.getMilliseconds()).slice(-3);
    _logBuffer.push(timestamp + ' - ' + message);
}

/**
 * ログバッファの内容をファイルに書き出し、バッファをクリアします。
 * ダイアログが閉じられる際など、特定のタイミングで呼び出されます。
 */
function flushLogBuffer() {
    if (_logBuffer.length === 0) {
        return;
    }

    try {
        var fileExists = LOG_FILE.exists;
        LOG_FILE.open("a", undefined, undefined, "UTF-8"); // 追記モードで開く
        if (!fileExists) {
            // ファイルが新規作成された場合のみヘッダーを書き込む
            LOG_FILE.writeln("--- Log Start: " + new Date().toString() + " ---");
        }
        for (var i = 0; i < _logBuffer.length; i++) {
            LOG_FILE.writeln(_logBuffer[i]);
        }
        LOG_FILE.close();
        _logBuffer = []; // バッファをクリア
    } catch (e) {
        // Fallback alert if logging fails (e.g., permissions issue for log file itself)
        // alert("ログファイルへの書き込み中にエラーが発生しました: " + e.message + "\nログファイルパス: " + LOG_FILE.fsName, "ログエラー", true);
    }
}


// 自動的に枝番と認識したい末尾のパターン
// これらのパターンは、ファイル名の末尾にアンダースコアまたはハイフンで区切られて存在する場合に枝番とみなされます。
var AUTO_BRANCH_SUFFIX_PATTERNS = [
    /^[a-z]$/i,   // 末尾が "a" から "z" の1文字 (大文字小文字を区別しない)
    /^\d{1,2}$/, // 末尾が1桁または2桁の数字 (例: "1", "01", "12")
    /^[a-z]\d{1,2}$/i, // 英字1文字に続いて数字1-2桁 (例: "b2", "a10")
];

// 区切り文字なしの枝番を判定するためのパターン（連番直後の1文字英字）
var NO_SEPARATOR_BRANCH_PATTERN = /^[a-z]$/i; // [a-zA-Z]から[a-z]iに統一

// 1桁または2桁の数字パターンを定義
var SHORT_SEQNUM_PATTERN = /^\d{1,2}$/;

// --- グローバルキャッシュ変数 ---
var _cachedPsdFiles = []; // フォルダ内のPSDファイルオブジェクトをキャッシュ (raw File objects)
var _cachedProcessedFiles = []; // extractComponentsで処理済みのファイル情報をキャッシュ
var _currentCachedFolderPath = ""; // 現在キャッシュされているフォルダのパス

// --- グローバルUI状態変数 ---
var isCustomSeqNumMode = false; // 連番入力モード (自動/手動) - true:手動, false:自動
var autoModeDigitsOnEntry = 4; // 自動モードから手動モードに切り替わる際のdigitsを保持
var isDigitsInputManuallyEdited = false; // digitsInputがユーザーによって手動編集されたかを示すフラグ
var _contextualBaseDigits = 0; // 現在のコンテキスト（アクティブなドキュメントまたは選択されたファイル）の基準となる桁数
var _manualSetDigitsValue = 0; // digitsInputが手動で編集された際に、その初期値を記憶する
var isBranchSeparatorManuallySet = false; // 枝番区切りがユーザーによって手動設定されたかを示すフラグ


// --- JSONのポリフィル (ExtendScript環境向け) ---
if (typeof JSON == 'undefined') {
    JSON = {};
    JSON.parse = function(s) { return eval('(' + s + ')'); };
    JSON.stringify = function(o) {
        if (o === null) return "null";
        if (typeof o == "string") {
            // JSON標準に則り、特殊文字と非ASCII文字をエスケープ
            var escaped = '';
            for (var i = 0; i < o.length; i++) {
                var charCode = o.charCodeAt(i);
                switch (charCode) {
                    case 0x22: escaped += '\\"'; break; // "
                    case 0x5c: escaped += '\\\\'; break; // \
                    case 0x2f: escaped += '\\/'; break; // / (JSONではエスケープ不要だが、一貫性のため)
                    case 0x08: escaped += '\\b'; // backspace
                    case 0x0c: escaped += '\\f'; // form feed
                    case 0x0a: escaped += '\\n'; // new line
                    case 0x0d: escaped += '\\r'; // carriage return
                    case 0x09: escaped += '\\t'; // tab
                    default:
                        if (charCode < 0x20 || charCode > 0x7e) { 
                            escaped += '\\u' + ('0000' + charCode.toString(16)).slice(-4);
                        } else {
                            escaped += o.charAt(i);
                        }
                        break;
                }
            }
            return '"' + escaped + '"';
        }
        if (typeof o == "number" || typeof o == "boolean") return o.toString();
        if (o.constructor === Array) {
            var arr = [];
            for (var i = 0; i < o.length; i++) {
                // 配列要素がundefinedの場合、JSON標準ではnullに変換される
                arr.push(JSON.stringify(o[i] === undefined ? null : o[i]));
            }
            return "[" + arr.join(",") + "]";
        }
        if (typeof o == "object") {
            // ExtendScript特有のオブジェクトを文字列に変換
            if (o instanceof File || o instanceof Folder) {
                return JSON.stringify(o.fsName); // File/Folderオブジェクトをパス文字列に変換
            }
            
            var obj = [];
            for (var p in o) {
                if (o.hasOwnProperty(p)) {
                    // プロパティの値がundefinedの場合、JSON標準ではそのプロパティは省略される
                    if (o[p] !== undefined) {
                        obj.push(JSON.stringify(p) + ":" + JSON.stringify(o[p]));
                    }
                }
            }
            return "{" + obj.join(",") + "}";
        }
        // 処理できない型の場合はnullの文字列を返す (JSON.parseでエラーにならないように)
        return "null"; 
    };
}

// --- パス文字列の正規化関数 ---
// パス区切りをフォワードスラッシュに統一する関数
function normalizePathForJSON(filePath) {
    if (filePath == null || filePath === "") return "";
    // Windowsのバックスラッシュをフォワードスラッシュに統一
    return filePath.replace(/\\/g, '/');
}

// JSONから読み込んだパスをバックスラッシュに変換して返す関数
function denormalizePathFromJSON(jsonPathString) {
    if (jsonPathString == null || jsonPathString === "") return "";
    // JSONから読み込んだパスのスラッシュをバックスラッシュに変換
    return jsonPathString.replace(/\//g, '\\');
}

function escapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}


// --- ヘルパー関数 ---

// 文字列の先頭と末尾の空白を削除する関数
function trimString(str) {
    if (str === null || str === undefined) return "";
    return str.replace(/^\s+|\s+$/g, '');
}

/**
 * ファイル名から接頭辞、連番、グループ名、枝番を抽出する関数
 * 例: "AAA_001_GroupA_b.psd" -> prefix="AAA_", seqNum="001", group="GroupA", branch="b", extension=".psd"
 * 例: "BBB_010.psd" -> prefix="BBB_", seqNum="010", group="", branch="", extension=".psd"
 */
function extractComponents(fileName) {
    var nameWithoutExt = decodeURIComponent(fileName).replace(/\.psd$/i, '');
    var prefix = "";
    var seqNum = "";
    var group = "";
    var branch = "";

    var tempName = nameWithoutExt;
    var lastSeparatorIndex = -1;
    var potentialBranchCandidate = "";
    
    // 1. 枝番を抽出（アンダースコア('_')を優先）
    lastSeparatorIndex = tempName.lastIndexOf('_');
    if (lastSeparatorIndex !== -1) {
        potentialBranchCandidate = tempName.substring(lastSeparatorIndex + 1);
        for (var i = 0; i < AUTO_BRANCH_SUFFIX_PATTERNS.length; i++) {
            if (potentialBranchCandidate.match(AUTO_BRANCH_SUFFIX_PATTERNS[i])) {
                branch = potentialBranchCandidate;
                tempName = tempName.substring(0, lastSeparatorIndex); // 枝番を除いた部分
                break;
            }
        }
    }

    // 2. アンダースコアで枝番が見つからなかった場合、ハイフン('-')を試す
    if (branch === "") {
        lastSeparatorIndex = tempName.lastIndexOf('-');
        if (lastSeparatorIndex !== -1) {
            potentialBranchCandidate = tempName.substring(lastSeparatorIndex + 1);
            for (var i = 0; i < AUTO_BRANCH_SUFFIX_PATTERNS.length; i++) {
                if (potentialBranchCandidate.match(AUTO_BRANCH_SUFFIX_PATTERNS[i])) {
                    branch = potentialBranchCandidate;
                    tempName = tempName.substring(0, lastSeparatorIndex); // 枝番を除いた部分
                    break;
                }
            }
        }
    }

    // 3. 区切り文字なしの枝番を抽出 (例: 1000a.psd の 'a')
    if (branch === "") {
        // 現在のtempNameから最後の数字列（連番候補）を見つける
        var allNumbersInCurrentTempName = tempName.match(/\d+/g);
        if (allNumbersInCurrentTempName && allNumbersInCurrentTempName.length > 0) {
            var lastSeqNumCandidate = allNumbersInCurrentTempName[allNumbersInCurrentTempName.length - 1];
            var lastSeqNumCandidateIndex = tempName.lastIndexOf(lastSeqNumCandidate);

            // 最後の連番候補の直後に文字があり、それが単一の英字であるかチェック
            if (lastSeqNumCandidateIndex !== -1 && (lastSeqNumCandidateIndex + lastSeqNumCandidate.length) < tempName.length) {
                var charAfterSeqNum = tempName.charAt(lastSeqNumCandidateIndex + lastSeqNumCandidate.length);
                // 1文字で、NO_SEPARATOR_BRANCH_PATTERNに一致し、かつそれがファイル名の末尾である場合
                if (charAfterSeqNum.match(NO_SEPARATOR_BRANCH_PATTERN) && (lastSeqNumCandidateIndex + lastSeqNumCandidate.length + 1) === tempName.length) {
                    branch = charAfterSeqNum;
                    tempName = tempName.substring(0, lastSeqNumCandidateIndex + lastSeqNumCandidate.length); // 枝番を除いた部分
                }
            }
        }
    }

    // 探る動作: 最後の数字列が短い場合に、手前の数字列と間の文字を評価し直す
    // このロジックは、既存の枝番抽出でbranchが空の場合のみ実行される
    if (branch === "") {
        // ファイル名を数字と非数字のセグメントに分解
        var segments = tempName.match(/(\d+)|(\D+)/g);
        
        // 少なくとも「数字」「非数字」「数字」の3セグメントが存在する場合にのみ探る動作を試みる
        if (segments && segments.length >= 3) {
            var lastSegment = segments[segments.length - 1]; // 例: "2"
            var secondLastSegment = segments[segments.length - 2]; // 例: "b"
            var thirdLastSegment = segments[segments.length - 3]; // 例: "005"

            var isLastSegmentNum = lastSegment.match(/^\d+$/);
            var isSecondLastSegmentAlpha = secondLastSegment.match(NO_SEPARATOR_BRANCH_PATTERN); // NO_SEPARATOR_BRANCH_PATTERNを再利用
            var isThirdLastSegmentNum = thirdLastSegment.match(/^\d+$/);

            // 最後の数字が1-2桁で、その直前が1文字の英字で、さらにその直前が数字の場合
            if (isLastSegmentNum && lastSegment.match(SHORT_SEQNUM_PATTERN) && // SHORT_SEQNUM_PATTERNを使用
                isSecondLastSegmentAlpha && isThirdLastSegmentNum) {
                
                var potentialBranch = secondLastSegment + lastSegment; // 例: "b" + "2" = "b2"

                // このpotentialBranchがAUTO_BRANCH_SUFFIX_PATTERNSに合致するか再評価
                var branchFoundInExploration = false;
                for (var i = 0; i < AUTO_BRANCH_SUFFIX_PATTERNS.length; i++) {
                    if (potentialBranch.match(AUTO_BRANCH_SUFFIX_PATTERNS[i])) {
                        branch = potentialBranch; // 新しい枝番を確定
                        seqNum = thirdLastSegment; // 新しい連番を確定 (手前の数字)
                        
                        // tempNameを、新しい連番の開始位置までで切り詰める
                        // 例: "AAA_005b2" -> "AAA_"
                        var originalStringBeforeThirdLastNum = tempName.substring(0, tempName.lastIndexOf(thirdLastSegment));
                        tempName = originalStringBeforeThirdLastNum;
                        
                        branchFoundInExploration = true;
                        break;
                    }
                }
            }
        }
    }

    // 残りの部分 (tempName) から、最後の数字列を連番として抽出
    // seqNumが既に「探る動作」によって設定されている場合は、このブロックはスキップされる
    if (seqNum === "") { 
        var allNumbersInTempName = tempName.match(/\d+/g);
        if (allNumbersInTempName && allNumbersInTempName.length > 0) {
            seqNum = allNumbersInTempName[allNumbersInTempName.length - 1]; // 最後の数字列を連番とする
            var seqNumIndex = tempName.lastIndexOf(seqNum);

            prefix = tempName.substring(0, seqNumIndex); // 連番の直前までを接頭辞
            group = tempName.substring(seqNumIndex + seqNum.length); // 連番の直後から末尾までをグループ名

            // グループ名の先頭にアンダースコアまたはハイフンがあれば除去
            if (group.length > 0 && (group.charAt(0) === '_' || group.charAt(0) === '-')) {
                group = group.substring(1);
            }
        } else {
            // 数字列が見つからない場合、tempName全体を接頭辞とする
            prefix = tempName;
            group = "";
            seqNum = "";
        }
    } else {
        // seqNumが「探る動作」によって設定された場合、tempNameは既にprefix部分になっている
        prefix = tempName;
        group = ""; // このケースでは、枝番の後にグループ名が続くパターンは考慮しない（最小限の変更のため）
    }
    
    return { prefix: prefix, seqNum: seqNum, group: group, branch: branch };
}


function loadSettings() {
    var defaultSettings = {
        save: {
            prefix: "",
            groupName: "",
            digits: 4,
            groupNames: [],
            prefixes: [],
            saveToAdditionalFolder: false,
            additionalFolderPath: "",
            lastUsedFolder: "",
            branchSeparator: "_" // 枝番の区切り文字設定
        },
        sort: {
            isAscending: true
        }
    };

    if (SETTINGS_FILE.exists) {
        try {
            SETTINGS_FILE.open("r", undefined, undefined, "UTF-8");
            var content = SETTINGS_FILE.read();
            SETTINGS_FILE.close();

            if (content) { // contentが空文字列でないことを確認
                var parsed = JSON.parse(content);
                defaultSettings.save = parsed.save || defaultSettings.save;
                defaultSettings.sort = parsed.sort || defaultSettings.sort;

                // 読み込み時にパスをdenormalizePathFromJSONを適用
                if (defaultSettings.save.additionalFolderPath) {
                    defaultSettings.save.additionalFolderPath = denormalizePathFromJSON(defaultSettings.save.additionalFolderPath);
                }
                if (defaultSettings.save.lastUsedFolder) {
                    defaultSettings.save.lastUsedFolder = denormalizePathFromJSON(defaultSettings.save.lastUsedFolder);
                }
                // branchSeparatorの読み込み (存在しない場合はデフォルト値を使用)
                if (parsed.save && parsed.save.branchSeparator) {
                    defaultSettings.save.branchSeparator = parsed.save.branchSeparator;
                }
            }
        } catch (e) {
            alert("設定ファイルの読み込み中にエラーが発生しました。\n新しい設定で開始します。\nエラー詳細: " + e.message, "設定読み込みエラー", true);
        }
    }
    return defaultSettings;
}

function saveSettings(settings) {
    var fileOpened = false;
    var finalErrorMessage = ""; // 最終的にアラートに表示するエラーメッセージ
    var filePathForDisplay = (SETTINGS_FILE && SETTINGS_FILE.fsName) ? SETTINGS_FILE.fsName : "設定ファイルパス不明";

    try {
        // SETTINGS_FILEオブジェクト自体の有効性を確認
        if (!(SETTINGS_FILE instanceof File)) {
            finalErrorMessage = "内部エラー: SETTINGS_FILEオブジェクトが不正です。";
            throw new Error(finalErrorMessage);
        }

        // 設定ファイルが存在するフォルダが存在するか確認し、なければ作成を試みる
        if (!SETTINGS_FILE.parent.exists) {
            if (!SETTINGS_FILE.parent.create()) {
                finalErrorMessage = "フォルダ作成エラー: 設定ファイルを保存するフォルダを作成できませんでした。\nパス: " + SETTINGS_FILE.parent.fsName;
                throw new Error(finalErrorMessage);
            }
        }

        // 1. ファイルを開く
        try {
            SETTINGS_FILE.open("w", undefined, undefined, "UTF-8");
            fileOpened = true;
        } catch (openError) {
            finalErrorMessage = "ファイルオープンエラー: " + (openError ? (openError.message || openError.toString()) : "不明");
            throw new Error(finalErrorMessage); // 外側のtry-catchで捕捉させる
        }

        var dataToSave;
        try {
            // 'settings'オブジェクトがundefinedやnullでないことを確認
            if (settings === undefined || settings === null || typeof settings !== 'object') {
                finalErrorMessage = "内部エラー: 保存しようとしている設定オブジェクトが不正です (null/undefined/非オブジェクト)。";
                throw new Error(finalErrorMessage);
            }
            if (settings.save === undefined || settings.save === null || typeof settings.save !== 'object') {
                finalErrorMessage = "内部エラー: 保存しようとしている設定オブジェクトの 'save' プロパティが不正です (null/undefined/非オブジェクト)。";
                throw new Error(finalErrorMessage);
            }
            if (settings.sort === undefined || settings.sort === null || typeof settings.sort !== 'object') {
                finalErrorMessage = "内部エラー: 保存しようとしている設定オブジェクトの 'sort' プロパティが不正です (null/undefined/非オブジェクト)。";
                throw new Error(finalErrorMessage);
            }
            
            var tempJsonString = JSON.stringify(settings);
            if (tempJsonString === undefined) {
                finalErrorMessage = "内部エラー: JSON.stringifyがundefinedを返しました。設定オブジェクトの内容を確認してください。";
                throw new Error(finalErrorMessage);
            }
            
            dataToSave = JSON.parse(tempJsonString);

            if (dataToSave === undefined || dataToSave === null || typeof dataToSave !== 'object') {
                finalErrorMessage = "内部エラー: JSONパース後のデータが不正です (undefined/null/非オブジェクト)。";
                throw new Error(finalErrorMessage);
            }
            if (dataToSave.save === undefined || dataToSave.save === null || typeof dataToSave.save !== 'object') {
                finalErrorMessage = "内部エラー: JSONパース後のデータの 'save' プロパティが不正です (undefined/null/非オブジェクト)。";
                throw new Error(finalErrorMessage);
            }

        } catch (jsonError) {
            finalErrorMessage = "JSONシリアライズ/デシリアライズエラー: " + (jsonError ? (jsonError.message || jsonError.toString()) : "不明") + "\n設定オブジェクトの構造を確認してください。";
            throw new Error(finalErrorMessage);
        }
        
        // パスの正規化
        if (dataToSave.save.additionalFolderPath) {
            dataToSave.save.additionalFolderPath = normalizePathForJSON(dataToSave.save.additionalFolderPath);
        }
        if (dataToSave.save.lastUsedFolder) {
            dataToSave.save.lastUsedFolder = normalizePathForJSON(dataToSave.save.lastUsedFolder);
        }

        var finalJsonString = JSON.stringify(dataToSave, null, 2);

        // 2. ファイルに書き込む
        try {
            SETTINGS_FILE.write(finalJsonString);
        } catch (writeError) {
            finalErrorMessage = "ファイル書き込みエラー: " + (writeError ? (writeError.message || writeError.toString()) : "不明");
            throw new Error(finalErrorMessage);
        }

    } catch (e) {
        if (!finalErrorMessage) { // 既に詳細なメッセージが設定されていなければ
            var errorType = "不明なエラー";
            if (e instanceof Error) { // Errorオブジェクトの場合
                if (e.name) { errorType = e.name; }
                finalErrorMessage = errorType + ": " + (e.message || e.toString());
            } else if (e !== null && e !== undefined) { // Errorオブジェクトではないが値がある場合
                finalErrorMessage = "非標準エラー: " + e.toString();
            } else {
                finalErrorMessage = "不明なエラーが発生しました (エラーオブジェクトがnull/undefined)。";
            }
        }
        
        // ファイルパス情報を追加
        finalErrorMessage += "\n対象ファイル: " + filePathForDisplay;
        
    } finally {
        // 3. ファイルを閉じる (ファイルが開かれていた場合のみ)
        if (fileOpened && SETTINGS_FILE && SETTINGS_FILE.isOpen) {
            try {
                SETTINGS_FILE.close();
            } catch (closeError) {
                var closeErrorMessage = "設定ファイルのクローズ中にエラーが発生しました。\n詳細: " + (closeError ? (closeError.message || closeError.toString()) : "不明");
                finalErrorMessage = (finalErrorMessage ? finalErrorMessage + "\n" : "") + closeErrorMessage;
            }
        }
        
        // 最終的なエラーメッセージがあればアラート表示
        if (finalErrorMessage) {
            alert("設定の保存中にエラーが発生しました。\n" + finalErrorMessage, "設定保存エラー", true);
        }
    }
}


/**
 * 指定されたフォルダ内のPSDファイルを読み込み、キャッシュに格納します。
 * @param {Folder} folder - PSDファイルを読み込む対象フォルダ (現在は使用されないが引数として残す)
 * @param {string} currentPrefix - 現在の接頭辞（連番計算のフィルタリングに使用）
 * @param {number} digits - 連番の桁数 (この関数では参照されないが、引数として残す)
 * @param {boolean} useCurrentDocNumber - 現在のドキュメントの連番を優先するかどうか (枝番作成用)
 * @returns {object} {nextNumber: number, paddedNumber: string} 次の連番情報
 */
function getNextSequentialInfo(folder, currentPrefix, digits, useCurrentDocNumber) {
    var maxNumber = 0;

    // _cachedProcessedFiles を使用
    var files = _cachedProcessedFiles; 

    // 1. フォルダ内の既存ファイルから最大連番を検索
    try {
        for (var i = 0; i < files.length; i++) {
            // キャッシュされたコンポーネントを直接使用
            var components = files[i].components;

            // 抽出された接頭辞がcurrentPrefixと一致し、かつ連番が抽出できた場合のみ考慮
            if (components.prefix === currentPrefix && components.seqNum !== "") {
                var currentFileNumber = parseInt(components.seqNum, 10);
                if (!isNaN(currentFileNumber) && currentFileNumber > maxNumber) {
                    maxNumber = currentFileNumber;
                }
            }
        }
    } catch (e) {
        logMessage("getNextSequentialInfoでファイル名の解析中にエラー: " + e.message);
        // エラーが発生した場合もデフォルトの連番 (1) を返す
        return { nextNumber: 1, paddedNumber: (Array(digits + 1).join("0") + "1").slice(-digits) };
    }

    var newNumber = maxNumber + 1; // Default: next number based on folder content

    // 2. 現在アクティブなドキュメントの連番を考慮する (枝番作成モードの場合のみ)
    if (useCurrentDocNumber && app.documents.length > 0) {
        var currentDocName = decodeURIComponent(app.activeDocument.name);
        var docComponents = extractComponents(currentDocName); // Still need to extract for active doc, as it might not be in _cachedProcessedFiles
        if (docComponents.seqNum !== "") {
            var docNumber = parseInt(docComponents.seqNum, 10);
            if (!isNaN(docNumber)) {
                newNumber = docNumber;
            }
        }
    }

    var safeDigits = (isNaN(digits) || digits < 1) ? 1 : digits;
    var actualNumLength = String(newNumber).length;
    var finalDigits = Math.max(safeDigits, actualNumLength);
    var paddedNumber = (Array(finalDigits + 1).join("0") + String(newNumber)).slice(-finalDigits);

    return {
        nextNumber: newNumber,
        paddedNumber: paddedNumber
    };
}

/**
 * 連番の最終的なパディング桁数を計算します。
 * @param {boolean} isCustomMode - 現在カスタム連番モードか
 * @param {string} seqNumInputText - seqNumInputの現在のテキスト
 * @param {number} digitsInputSelectedValue - digitsInputリストボックスの選択値 (ユーザーが現在UIで選択している値)
 * @param {number} nextSeqNumActualLength - 自動モードで計算された次の連番の実際の桁数 (例: 100 -> 3)
 * @param {number} contextualBaseDigits - _contextualBaseDigitsの値
 * @param {number} manualSetDigitsValue - _manualSetDigitsValueの値
 * @param {boolean} isDigitsInputManuallyEdited - digitsInputが手動編集されたか
 * @returns {number} 最終的なパディング桁数 (1-9)
 */
function calculateFinalPaddingDigits(isCustomMode, seqNumInputText, digitsInputSelectedValue, nextSeqNumActualLength, contextualBaseDigits, manualSetDigitsValue, isDigitsInputManuallyEdited) {
    var finalPaddingDigits;

    // User's current selection from the dropdown is always a base for the desired padding.
    finalPaddingDigits = digitsInputSelectedValue;

    var seqNumInputParsed = parseInt(seqNumInputText, 10);
    // seqNumInputが有効な数字としてパースできる場合の実際の桁数
    var currentSeqNumLengthFromInput = (!isNaN(seqNumInputParsed) && seqNumInputText !== "") ? String(seqNumInputParsed).length : 0;

    if (isCustomMode) {
        // 手動モードの場合
        if (seqNumInputText === "" || !seqNumInputText.match(/^\d+$/) || seqNumInputText.length > 9) {
            // seqNumInputが空白、数字以外、または10桁以上の場合 (無効入力)
            // この場合、seqNumInputの入力は無視されるが、digitsInputの桁数はユーザーの選択とベース値を考慮
            if (isDigitsInputManuallyEdited) {
                finalPaddingDigits = Math.max(finalPaddingDigits, manualSetDigitsValue);
            } else {
                finalPaddingDigits = Math.max(finalPaddingDigits, contextualBaseDigits);
            }
        } else {
            // seqNumInputが有効な数字の場合
            // ユーザーの入力桁数、digitsInputの選択、そしてベース値の最大を採用
            if (isDigitsInputManuallyEdited) {
                finalPaddingDigits = Math.max(finalPaddingDigits, currentSeqNumLengthFromInput, manualSetDigitsValue);
            } else {
                finalPaddingDigits = Math.max(finalPaddingDigits, currentSeqNumLengthFromInput, contextualBaseDigits);
            }
        }
    } else {
        // 自動モードの場合
        // ユーザーの選択、次の連番の実際の桁数、そしてベース値の最大を採用
        if (isDigitsInputManuallyEdited) {
            finalPaddingDigits = Math.max(finalPaddingDigits, nextSeqNumActualLength, manualSetDigitsValue);
        } else {
            finalPaddingDigits = Math.max(finalPaddingDigits, nextSeqNumActualLength, contextualBaseDigits);
        }
    }
    
    // 最終的な桁数を1-9に抑制し、最低1桁を保証
    return Math.max(1, Math.min(finalPaddingDigits, 9));
}


/**
 * ファイルを保存する主要な関数。
 * @param {Folder} outputFolder - 保存先のフォルダオブジェクト。
 * @param {string} prefix - ファイル名の接頭辞。
 * @param {string} groupName - ファイル名のグループ名。
 * @param {string} branchNumber - ファイル名の枝番。
 * @param {number} digits - 連番の桁数。
 * @param {boolean} useCurrentDocNumber - 現在のドキュメントの連番を優先するかどうか (枝番作成用)
 * @param {Folder} additionalOutputFolder - 追加の保存先フォルダオブジェクト（オプション）。
 * @param {object} allSettings - 全てのスクリプト設定オブジェクト。
 * @param {boolean} isCustomSeqNumMode - カスタム連番モードが有効か。
 * @param {EditText} seqNumInputUI - 連番入力フィールドのUI要素。
 * @param {DropDownList} digitsInputUI - 連番桁数入力フィールドのUI要素。
 * @param {DropDownList} branchSeparatorDropdownUI - 枝番区切りドロップダウンのUI要素。
 * @returns {boolean} 保存が成功した場合はtrue、失敗した場合はfalse。
 */
function performSave(outputFolder, prefix, groupName, branchNumber, digits, useCurrentDocNumber, additionalOutputFolder, allSettings, isCustomSeqNumMode, seqNumInputUI, digitsInputUI, branchSeparatorDropdownUI) {
    branchNumber = trimString(branchNumber);

    var originalDoc = app.activeDocument;
    if (!originalDoc) {
        alert("ERROR: アクティブなドキュメントが見つかりません。", "エラー", true);
        return false;
    }

    // A. finalPaddingDigits の決定ロジック
    // performSave内でも同じロジックでfinalPaddingDigitsを決定
    var nextInfoForCalc = getNextSequentialInfo(outputFolder, prefix, 4, useCurrentDocNumber); // 仮のdigitsで取得
    var nextSeqNumActualLengthForSave = String(nextInfoForCalc.nextNumber).length;

    var finalPaddingDigits = calculateFinalPaddingDigits(
        isCustomSeqNumMode,
        seqNumInputUI.text,
        parseInt(digitsInputUI.selection.text, 10),
        nextSeqNumActualLengthForSave,
        _contextualBaseDigits,
        _manualSetDigitsValue,
        isDigitsInputManuallyEdited
    );
    
    // 最終的な桁数を1-9に抑制し、最低1桁を保証
    finalPaddingDigits = Math.max(1, Math.min(finalPaddingDigits, 9)); 


    var nextInfo = getNextSequentialInfo(outputFolder, prefix, finalPaddingDigits, useCurrentDocNumber);

    // B. 実際に使用される連番の文字列（actualSeqNum）の決定ロジック
    var actualSeqNum;
    if (isCustomSeqNumMode) {
        var rawCustomNum = seqNumInputUI.text;
        var num = parseInt(rawCustomNum, 10);
        var currentSeqNumLength = String(num).length;

        if (rawCustomNum === "") { // seqNumInputが空白の場合
            actualSeqNum = "";
        } else if (!rawCustomNum.match(/^\d+$/) || currentSeqNumLength > 9 || seqNumInputUI.graphics.font.style === "BOLD") {
            // seqNumInputが数字以外、または10桁以上、または太字警告中の場合
            actualSeqNum = nextInfo.paddedNumber; // 自動モードの連番にフォールバック
        } else {
            // seqNumInputが有効な数字の場合
            actualSeqNum = (Array(finalPaddingDigits + 1).join("0") + String(num)).slice(-finalPaddingDigits);
        }
    } else { // 自動モードの場合
        actualSeqNum = nextInfo.paddedNumber;
    }

    var newFileName = prefix;
    if (actualSeqNum !== "") { // 連番が空でない場合のみ追加
        newFileName += actualSeqNum;
    }


    if (groupName && groupName.length > 0) {
        newFileName += "_" + groupName;
    }
    
    if (branchNumber && branchNumber.length > 0) {
        // branchSeparatorDropdownUIから現在の選択を取得
        var separatorText = branchSeparatorDropdownUI.selection.text;
        var separator;
        if (separatorText === "(なし)") {
            separator = "none";
        } else if (separatorText === "- ") {
            separator = "-";
        } else { // "_" またはその他の予期しない値の場合
            separator = "_";
        }

        if (separator === "none") {
            newFileName += branchNumber;
        } else {
            newFileName += separator + branchNumber;
        }
    }

    newFileName += ".psd";
    var savePath = new File(outputFolder.fsName + "/" + newFileName);

    if (savePath.exists) {
        var overwriteConfirm = confirm(
            "警告: 指定されたファイル名で既にファイルが存在します。\n" +
            "ファイル名: \"" + decodeURIComponent(savePath.name) + "\"\n\n" + 
            "上書きしますか？",
            false,
            "ファイル重複警告"
        );
        if (!overwriteConfirm) {
            return false;
        }
    }

    var psdSaveOptions = new PhotoshopSaveOptions();
    psdSaveOptions.embedColorProfile = true;
    psdSaveOptions.layers = true;
    psdSaveOptions.annotations = true;
    psdSaveOptions.alphaChannels = true;
    psdSaveOptions.spotColors = true;
    psdSaveOptions.iccProfile = true;

    try {
        originalDoc.saveAs(savePath, psdSaveOptions, true, Extension.LOWERCASE);

        if (additionalOutputFolder instanceof Folder && additionalOutputFolder.exists) {
            var additionalSavePath = new File(additionalOutputFolder.fsName + "/" + newFileName);
            var tempDoc = originalDoc.duplicate();
            tempDoc.saveAs(additionalSavePath, psdSaveOptions, true, Extension.LOWERCASE);
            tempDoc.close(SaveOptions.DONOTSAVECHANGES);
        } else if (additionalOutputFolder) {
             // Additional folder invalid/not exists, skip.
        }

        originalDoc.close(SaveOptions.DONOTSAVECHANGES);
        app.open(savePath);
        return true;
    } catch (e) {
        alert("ファイルの保存または更新中にエラーが発生しました: " + e.message + "\nエラー発生箇所: performSave (行: " + e.line + ")", "エラー", true);
        return false;
    }
}


function arrayContains(arr, val) {
    var trimmedVal = trimString(val);
    for (var i = 0; i < arr.length; i++) {
        if (trimString(arr[i]) === trimmedVal) {
            return true;
        }
    }
    return false;
}

function truncateFileName(fileName, maxLength) {
    if (fileName.length <= maxLength) {
        return fileName;
    }
    var dotIndex = fileName.lastIndexOf('.');
    if (dotIndex > 0) {
        var name = fileName.substring(0, dotIndex);
        var ext = fileName.substring(dotIndex);
        if (name.length > maxLength - ext.length - 3) {
            name = name.substring(0, maxLength - ext.length - 3);
        }
        return name + '...' + ext;
    }
    return fileName.substring(0, maxLength - 3) + '...';
}

/**
 * 2つの文字列を比較し、「a→A→b→B」の順になるように調整します。
 * まず大文字小文字を区別せずに比較し、同じ場合は小文字を優先します。
 * さらに、先頭の特定区切り文字（_,-）を無視した比較を優先し、その後元の文字列で比較します。
 * @param {string} s1 - 比較する最初の文字列
 * @param {string} s2 - 比較する2番目の文字列
 * @returns {number} s1がs2より小さい場合は負の値、大きい場合は正の値、等しい場合は0
 */
function compareStringsManually(s1, s2) {
    // Helper to strip leading underscore or hyphen for primary comparison
    function stripLeadingSeparator(str) {
        if (str.length > 0 && (str.charAt(0) === '_' || str.charAt(0) === '-')) {
            return str.substring(1);
        }
        return str;
    }

    var s1_stripped = stripLeadingSeparator(s1);
    var s2_stripped = stripLeadingSeparator(s2);

    var lowerS1_stripped = s1_stripped.toLowerCase();
    var lowerS2_stripped = s2_stripped.toLowerCase();

    // 1. まず、先頭の区切り文字を無視した文字列で大文字小文字を区別せずに比較
    var len1_stripped = lowerS1_stripped.length;
    var len2_stripped = lowerS2_stripped.length;
    var minLen_stripped = Math.min(len1_stripped, len2_stripped);

    for (var k = 0; k < minLen_stripped; k++) {
        var char1 = lowerS1_stripped.charCodeAt(k);
        var char2 = lowerS2_stripped.charCodeAt(k);
        if (char1 !== char2) {
            return char1 - char2;
        }
    }

    // 長さが異なる場合、短い方が先
    var lengthComparison_stripped = len1_stripped - len2_stripped;
    if (lengthComparison_stripped !== 0) {
        return lengthComparison_stripped;
    }

    // 2. 区切り文字を無視した比較で同じだった場合、元の文字列（大文字小文字を区別）で比較し、小文字を優先
    // これは以前のロジックと同じ
    var len1_orig = s1.length;
    var len2_orig = s2.length;
    var minLen_orig = Math.min(len1_orig, len2_orig);

    for (var k = 0; k < minLen_orig; k++) {
        var char1_orig = s1.charCodeAt(k);
        var char2_orig = s2.charCodeAt(k);
        if (char1_orig !== char2_orig) {
            // 小文字を優先 (例: 'a' (97) vs 'A' (65) -> 65 - 97 = -32. 'a' が 'A' より前に来る)
            return char2_orig - char1_orig;
        }
    }
    
    // 長さが異なる場合、短い方が先
    return len1_orig - len2_orig;
}

/**
 * フルファイル名文字列の自然順ソート比較関数（フォールバック用）。
 * @param {string} a - 比較する最初のファイル名文字列
 * @param {string} b - 比較する2番目のファイル名文字列
 * @returns {number} aがbより小さい場合は負の値、大きい場合は正の値、等しい場合は0
 */
function _fallbackNaturalSortCompare(a, b) {
    var ax = [], bx = [];

    // Split strings into alternating number and non-number parts
    // $1 captures digits, $2 captures non-digits
    a.replace(/(\d+)|(\D+)/g, function(match, p1, p2) {
        if (p1) { // It's a number
            ax.push([parseInt(p1, 10), '']); // Store as [number, empty string]
        } else { // It's a non-number
            ax.push([NaN, p2]); // Use NaN for non-numeric parts
        }
    });
    b.replace(/(\d+)|(\D+)/g, function(match, p1, p2) {
        if (p1) { // It's a number
            bx.push([parseInt(p1, 10), '']);
        } else { // It's a non-number
            bx.push([NaN, p2]);
        }
    });

    var i = 0;
    while (ax.length && bx.length) {
        i++;
        var an = ax.shift(); // [number_val_or_NaN, string_val]
        var bn = bx.shift(); // [number_val_or_NaN, string_val]

        var isAnNum = !isNaN(an[0]);
        var isBnNum = !isNaN(bn[0]);

        // Case 1: Both are numbers
        if (isAnNum && isBnNum) {
            var nn = an[0] - bn[0];
            if (nn !== 0) {
                return nn;
            }
        }
        // Case 2: One is number, one is non-number
        else if (isAnNum && !isBnNum) {
            return -1; // Number comes before non-number
        }
        else if (!isAnNum && isBnNum) {
            return 1; // Non-number comes after number
        }
        // Case 3: Both are non-numbers (or equal numbers)
        // Compare their string parts using manual comparison (case-sensitive, then case-insensitive tie-breaker)
        var sn = compareStringsManually(an[1], bn[1]); // ここを変更
        if (sn !== 0) {
            return sn;
        }
    }

    // If one array is exhausted, the shorter one comes first
    return ax.length - bx.length;
}

/**
 * キャッシュされたファイルオブジェクトのコンポーネントに基づいて自然順ソート比較を行います。
 * @param {object} objA - 比較する最初のファイルオブジェクト ({name: string, file: File, components: object})
 * @param {object} objB - 比較する2番目のファイルオブジェクト ({name: string, file: File, components: object})
 * @returns {number} objAがobjBより小さい場合は負の値、大きい場合は正の値、等しい場合は0
 */
function naturalSortCompare(objA, objB) {
    var compA = objA.components;
    var compB = objB.components;

    // 高速パス: 両方シンプルファイル名で接頭辞が同じなら連番比較のみ
    // シンプルファイル名の定義: groupとbranchが空でseqNumが有効な数字
    var isSimpleFilenameA = (compA.group === "" && compA.branch === "" && compA.seqNum !== "" && !isNaN(parseInt(compA.seqNum, 10)));
    var isSimpleFilenameB = (compB.group === "" && compB.branch === "" && compB.seqNum !== "" && !isNaN(parseInt(compB.seqNum, 10)));

    if (isSimpleFilenameA && isSimpleFilenameB && compA.prefix === compB.prefix) {
        // 高速パス使用
        _fastPathCount++; // 高速パスが使用された回数をカウント
        // 連番部分を数値として直接比較
        return parseInt(compA.seqNum, 10) - parseInt(compB.seqNum, 10);
    }

    // 通常パス: 高速パスの条件に合致しない場合、既存の複雑な比較ロジックを実行
    _normalPathCount++; // 通常パスが使用された回数をカウント

    // 1. Compare Prefix
    var prefixComparison = compareStringsManually(compA.prefix, compB.prefix);
    if (prefixComparison !== 0) {
        return prefixComparison;
    }

    // 2. Compare Sequence Number
    var seqA = parseInt(compA.seqNum, 10);
    var seqB = parseInt(compB.seqNum, 10);

    var isSeqANum = !isNaN(seqA) && compA.seqNum !== "";
    var isSeqBNum = !isNaN(seqB) && compB.seqNum !== "";

    if (isSeqANum && isSeqBNum) {
        var seqNumComparison = seqA - seqB;
        if (seqNumComparison !== 0) {
            return seqNumComparison;
        }
    } else if (isSeqANum && !isSeqBNum) {
        return -1; // Numbered comes before non-number
    } else if (!isSeqANum && isSeqBNum) {
        return 1; // Non-numbered comes after number
    }
    // If both are non-numbers or equal, continue to group

    // 3. Compare Group
    var groupComparison = compareStringsManually(compA.group, compB.group);
    if (groupComparison !== 0) {
        return groupComparison;
    }

    // 4. Compare Branch
    var branchComparison = compareStringsManually(compA.branch, compB.branch);
    if (branchComparison !== 0) {
        return branchComparison;
    }

    // 5. If all components are identical, use the full original name as a final tie-breaker
    // This handles cases where components are identical but the full names might have subtle differences
    // or unparsed parts that need to be naturally sorted.
    return _fallbackNaturalSortCompare(objA.name, objB.name);
}


// ====================================================================
// 三段階ソートの新しいロジック (v311で追加)
// ====================================================================

// 第二段階で使用する軽量な比較関数 (接頭辞と連番のみを比較)
// objA, objB は {name: string, file: File, components: object} オブジェクトを想定
function naturalSortCompareLight(objA, objB) {
    _lightSortPathCount++; // 軽量ソートパスが使用された回数をカウント

    var compA = objA.components;
    var compB = objB.components;

    // 1. 接頭辞の比較 (この関数が呼ばれる時点で同じ接頭辞のグループ内なので、通常は0になるはずだが念のため)
    // var result = compareStringsManually(compA.prefix, compB.prefix);
    // if (result !== 0) return result;

    // 2. 連番の比較
    var seqA = parseInt(compA.seqNum, 10);
    var seqB = parseInt(compB.seqNum, 10);

    var isSeqANum = !isNaN(seqA) && compA.seqNum !== "";
    var isSeqBNum = !isNaN(seqB) && compB.seqNum !== "";

    if (isSeqANum && isSeqBNum) {
        result = seqA - seqB;
        if (result !== 0) return result;
    } else if (isSeqANum && !isSeqBNum) {
        return -1; // Aに連番がありBにない場合、Aを後に
    } else if (isSeqANum === false && isSeqBNum === true) { // Bに連番がありAにない場合、Bを後に
        return 1;
    }
    
    // 連番まで同じ場合は、この段階では同値と見なす (安定ソートに依存)
    // 最終的な順序は第三段階で決定される
    return 0;
}

// 第一段階と第二段階を組み合わせた処理
// ファイルを接頭辞でグループ化し、各グループ内で軽量ソートを行う
function _groupAndSortByPrefix(processedFiles) {
    var groupedFiles = {}; // { "prefix1": [fileInfo1, fileInfo2], "prefix2": [...] }
    
    // 第一段階: 接頭辞による事前グループ化
    for (var i = 0; i < processedFiles.length; i++) {
        var fileInfo = processedFiles[i];
        var prefix = fileInfo.components.prefix; // componentsプロパティにアクセス
        if (!groupedFiles[prefix]) {
            groupedFiles[prefix] = [];
        }
        groupedFiles[prefix].push(fileInfo);
    }

    var sortedKeys = [];
    for (var key in groupedFiles) {
        if (groupedFiles.hasOwnProperty(key)) {
            sortedKeys.push(key);
        }
    }
    // 接頭辞自体を辞書順でソート
    sortedKeys.sort(compareStringsManually);

    var combinedSortedFiles = [];
    // 第二段階: 各接頭辞グループ内での高速パス優先ソート
    for (var k = 0; k < sortedKeys.length; k++) {
        var prefixKey = sortedKeys[k];
        var group = groupedFiles[prefixKey];
        // 各グループ内で naturalSortCompareLight を使ってソート
        group.sort(naturalSortCompareLight);
        combinedSortedFiles = combinedSortedFiles.concat(group);
    }

    return combinedSortedFiles;
}

// 第三段階: 同一連番ブロック内での詳細ソート
function _sortIdenticalSequenceBlocks(preSortedFiles) {
    var finalSortedFiles = [];
    var currentBlock = [];

    for (var i = 0; i < preSortedFiles.length; i++) {
        var currentFile = preSortedFiles[i];
        var prevFile = (i > 0) ? preSortedFiles[i - 1] : null;

        // 新しいブロックの開始を検出
        // 接頭辞または連番が変わる、または最初のファイルの場合
        if (prevFile === null || 
            currentFile.components.prefix !== prevFile.components.prefix || // componentsプロパティにアクセス
            currentFile.components.seqNum !== prevFile.components.seqNum) { // componentsプロパティにアクセス
            
            // 前のブロックがあればソートして追加
            if (currentBlock.length > 0) {
                currentBlock.sort(naturalSortCompare); // 既存の完全な比較関数を使用
                finalSortedFiles = finalSortedFiles.concat(currentBlock);
            }
            // 新しいブロックを開始
            currentBlock = [currentFile];
        } else {
            // 現在のブロックに追加
            currentBlock.push(currentFile);
        }
    }

    // 最後のブロックをソートして追加
    if (currentBlock.length > 0) {
        currentBlock.sort(naturalSortCompare); // 既存の完全な比較関数を使用
        finalSortedFiles = finalSortedFiles.concat(currentBlock);
    }

    return finalSortedFiles;
}

// 三段階ソートを統括するメイン関数
function performThreeStageSort(processedFiles) {
    // 第一段階 + 第二段階
    var preSortedFiles = _groupAndSortByPrefix(processedFiles);

    // 第三段階
    var finalSortedFiles = _sortIdenticalSequenceBlocks(preSortedFiles);

    return finalSortedFiles;
}

// ====================================================================
// UI関連の関数 (v310から変更なし)
// ====================================================================

/**
 * ファイル読み込み中に表示するモードレスパレットを作成して表示します。
 * @returns {object} { dialog: Window, progressBar: Progressbar } - 作成されたパレットとプログレスバーのオブジェクト
 */
function showLoadingPalette() {
    var loadingPalette = new Window("palette", "読み込み中...", undefined, { closeButton: false });
    loadingPalette.orientation = "column";
    loadingPalette.alignChildren = "center";
    loadingPalette.spacing = 10;
    loadingPalette.margins = 20;

    loadingPalette.add("statictext", undefined, "ファイルを読み込み中...");
    var progressBar = loadingPalette.add("progressbar", undefined, 0, 100);
    progressBar.preferredSize.width = 300;
    progressBar.value = 0; // 初期値

    loadingPalette.center();
    loadingPalette.show();
    loadingPalette.update(); // 強制的にUIを更新して表示を確定させる

    return { dialog: loadingPalette, progressBar: progressBar };
}

/**
 * ファイル名から枝番の区切り文字を推測します。
 * @param {string} nameWithoutExt - 拡張子を除いたファイル名
 * @param {string} extractedBranch - extractComponentsで抽出された枝番
 * @returns {string} 推測された区切り文字 ("_", "-", "none")
 */
function inferBranchSeparator(nameWithoutExt, extractedBranch) {
    if (!extractedBranch) return "none"; // 枝番がない場合は区切り文字もなし

    // 枝番がファイル名の末尾にあることを確認
    var branchStartIdx = nameWithoutExt.lastIndexOf(extractedBranch);
    if (branchStartIdx > 0 && (branchStartIdx + extractedBranch.length === nameWithoutExt.length)) {
        var charBeforeBranch = nameWithoutExt.charAt(branchStartIdx - 1);
        if (charBeforeBranch === '_') {
            return "_";
        } else if (charBeforeBranch === '-') {
            return "-";
        }
    }
    return "none"; // 見つからない場合、または区切り文字なしの場合
}

/**
 * 抽出されたコンポーネントを基に、グループ名履歴を考慮して最終的なグループ名と枝番を決定します。
 * @param {object} extractedInfo - extractComponentsから返されたオブジェクト {prefix, seqNum, group, branch}
 * @param {Array<string>} groupNamesHistory - グループ名履歴の配列
 * @returns {object} 処理されたコンポーネント {prefix, seqNum, group, branch}
 */
function processComponentsForUI(extractedInfo, groupNamesHistory) {
    var processedInfo = {
        prefix: extractedInfo.prefix,
        seqNum: extractedInfo.seqNum,
        group: extractedInfo.group,
        branch: extractedInfo.branch
    };

    // 枝番として抽出されたものがグループ名履歴に含まれる場合、それをグループ名として優先する
    if (processedInfo.branch !== "" && arrayContains(groupNamesHistory, processedInfo.branch)) {
        // 既存のグループ名があれば結合し、枝番はクリアする
        processedInfo.group = (processedInfo.group ? processedInfo.group + "_" : "") + processedInfo.branch;
        processedInfo.branch = "";
    }

    return processedInfo;
}


// --- メイン処理 ---
function main() {
    logMessage("--- スクリプト開始 ---");
    var scriptStartTime = new Date().getTime();

    // スクリプトのパス特定で致命的なエラーが発生した場合、ここで終了
    if (typeof fatalErrorOccurred !== 'undefined' && fatalErrorOccurred) {
        logMessage("致命的なエラーによりスクリプトを終了しました。");
        flushLogBuffer(); // ログバッファをフラッシュ
        return;
    }

    if (app.documents.length === 0) {
        alert("開いているドキュメントがありません。", "エラー", true);
        logMessage("エラー: 開いているドキュメントがありません。");
        flushLogBuffer(); // ログバッファをフラッシュ
        return;
    }

    var originalDoc = app.activeDocument;
    var isDocumentSaved = originalDoc.saved; 

    var defaultOutputFolder = null; // Initialize to null

    // ★★★ 修正1: パス取得はTry-Catchで安全に行い、失敗したらデスクトップを暫定設定する ★★★[v315]
    try {
        if (originalDoc.path && originalDoc.path.exists) {
             // パスが存在する場合、それを暫定フォルダとする
            defaultOutputFolder = originalDoc.path;
        } else {
             // パスが存在しない（未保存、リネーム後など）場合は、デスクトップを暫定フォルダとする
            defaultOutputFolder = Folder.desktop;
        }
    } catch (e) {
        // エラー（8103など）が発生した場合、ここで捕捉し、安全にデスクトップを設定
        logMessage("パス取得エラーを捕捉しました。デスクトップを暫定フォルダとします。エラー: " + e.message);
        defaultOutputFolder = Folder.desktop;
    }
    
    // Final check to ensure defaultOutputFolder is a valid Folder object
    if (!(defaultOutputFolder instanceof Folder) || !defaultOutputFolder.exists) {
        alert("有効なデフォルト保存先フォルダを特定できませんでした。スクリプトを終了します。", "エラー", true);
        logMessage("エラー: 有効なデフォルト保存先フォルダを特定できませんでした。");
        flushLogBuffer(); // ログバッファをフラッシュ
        return;
    }

    var settingsLoadStartTime = new Date().getTime();
    var allSettings = loadSettings();
    var settingsLoadEndTime = new Date().getTime();
    logMessage("設定読み込み完了: " + (settingsLoadEndTime - settingsLoadStartTime) + "ms");

    var saveHistory = allSettings.save;
    var currentSortSetting = allSettings.sort;

    // 最後に使用したフォルダを読み込むロジック (JSON履歴を最優先)
    var selectedFolder;
    var historyFolder;
    var historyPathValid = false;
    
    // 優先度1: JSON履歴のフォルダ[v315]
    if (saveHistory.lastUsedFolder) {
        // JSONパスの文字コード問題を回避するため、Try-Catchをここでも使用
        try {
            // denormalizePathFromJSONが存在することを前提
            historyFolder = new Folder(saveHistory.lastUsedFolder);
            if (historyFolder.exists) {
                selectedFolder = historyFolder;
                historyPathValid = true;
                logMessage("初期フォルダ: JSON履歴から取得しました。");
            }
        } catch(e) {
            logMessage("JSON履歴パスの解決中にエラー: " + e.message);
        }
    }
    
    // 優先度2: JSON履歴が使えない場合、暫定設定したdefaultOutputFolderを使用[v315]
    if (!historyPathValid) {
        selectedFolder = defaultOutputFolder;
        
        // selectedFolderがDesktopでない（=アクティブドキュメントのパスが有効だった）場合のみログ出力
        if (selectedFolder !== Folder.desktop) {
            logMessage("初期フォルダ: アクティブドキュメントのフォルダから取得しました。");
        } else {
            logMessage("初期フォルダ: デスクトップをフォールバックとして使用します。");
        }
    }

    // --- UIの作成 ---
    // UIウィンドウのタイトルバーの表示形式を「連番で保存 - [現在のドキュメント名] (元のフォルダパス)」に変更
    var currentDocName = decodeURIComponent(originalDoc.name);
    
    var originalDocPathString = "未保存"; // 初期値として安全な値を設定
    
    // ★★★ エラー回避のためのTry-Catchブロックでパス取得処理全体をガード ★★★
    try {
        if (originalDoc.path && originalDoc.path.exists) {
            // isDocumentSavedのチェックは不要だが、念のため安全なプロパティから取得を試みる
            originalDocPathString = originalDoc.path.fsName;
        } else {
             originalDocPathString = "未保存";
        }
    } catch (e) {
        // エラー（8103など）が発生した場合、ここで捕捉し、安全な初期値を維持
        logMessage("タイトルバーパス取得エラーを捕捉しました。\"(未保存)\"と表示します。エラー: " + e.message);
        originalDocPathString = "未保存";
    }
    
    // タイトルバーのパス区切り文字を円マークに統一
    if ($.os.indexOf("Windows") !== -1) { // Windows OSの場合のみ適用
        originalDocPathString = originalDocPathString.replace(/\\/g, '¥');
    }
    var dialogTitle = "連番で保存 - " + currentDocName + " (" + originalDocPathString + ")";

    var dialog = new Window("dialog", dialogTitle);
    dialog.orientation = "column";
    dialog.spacing = 10;
    dialog.margins = 15;
    dialog.onShow = function() {
        this.layout.layout(true);
    };

    // ダイアログが閉じられる際にログバッファをフラッシュするイベントハンドラを設定
    dialog.onClose = function() {
        logMessage("ソート比較統計: 高速パス使用回数 = " + _fastPathCount + ", 通常パス使用回数 = " + _normalPathCount + ", 軽量ソートパス使用回数 = " + _lightSortPathCount);
        logMessage("ダイアログクローズイベント発生。ログバッファをフラッシュします。");
        flushLogBuffer();
    };


    // 診断用: ダイアログオブジェクトが有効かチェック
    if (dialog === undefined || dialog === null) {
        alert("エラー: ダイアログオブジェクトが未定義です。スクリプトを終了します。", "UIエラー", true);
        logMessage("エラー: ダイアログオブジェクトが未定義です。");
        flushLogBuffer(); // ログバッファをフラッシュ
        return; 
    }


    // --- 保存先フォルダ ---
    var folderPanel = dialog.add("panel", undefined, "保存先フォルダ");
    folderPanel.alignChildren = "fill";
    folderPanel.alignment = ["fill", "top"]; // 横はフィル、縦は上揃えに固定
    var folderGroup = folderPanel.add("group");
    folderGroup.orientation = "row";
    var folderPathText = folderGroup.add("edittext", undefined, selectedFolder.fsName, { readonly: true }); 
    folderPathText.preferredSize.width = 450; // 幅を調整
    
    // 現在のフォルダへ移動ボタン
    var currentFolderBtn = folderGroup.add("button", undefined, "現在のフォルダへ");
    currentFolderBtn.preferredSize.width = 100; // 幅は100に戻します（UIバランスのため）
    
    currentFolderBtn.onClick = function() {
        logMessage("「現在のフォルダへ」ボタンクリック");
        
        // 既に無効化されている場合は処理をスキップ
        if (!currentFolderBtn.enabled) {
            logMessage("クリック処理スキップ: ボタンは無効化されています。");
            return;
        }
        
        var btnStartTime = new Date().getTime();
        
        // パスが有効であることはボタンの有効化で保証されているため、ここではパス取得のみを行う
        var currentDocPath;
        try {
            // エラー回避のためtry-catchでガード
            currentDocPath = app.activeDocument.path;
        } catch (e) {
            logMessage("エラー: currentDocPath取得中にエラーが発生しましたが、ボタンは無効化されるべきでした。");
            return; // 念のため
        }
        
        selectedFolder = currentDocPath; // Valid path guaranteed
        
        var loadingInfo = showLoadingPalette(); // 読み込みパレットを表示
        try {
            updateFileListAndSort(true, loadingInfo.progressBar, loadingInfo.dialog); // フォルダ変更時はキャッシュを強制更新
            initializeFields(); // コンテキスト変更に伴い、初期フィールドと_contextualBaseDigitsを再設定
        } catch (e) {
            logMessage("「現在のフォルダへ」ボタン処理中にエラー: " + e.message);
        } finally {
            loadingInfo.dialog.close(); // 読み込みパレットを閉じる
            var btnEndTime = new Date().getTime();
            logMessage("「現在のフォルダへ」ボタン処理完了: " + (btnEndTime - btnStartTime) + "ms");
        }

        folderPathText.text = selectedFolder.fsName; // UI更新
        updateCurrentFolderButtonState(); // ★状態を更新
        updateNextFileNamePreview();
        // lastUsedFolderを更新
        saveHistory.lastUsedFolder = selectedFolder.fsName;
        saveSettings(allSettings);
    };
    
    // ★★★ 修正2: ボタン状態更新関数を定義する ★★★[v317]
    // (main()関数内で、このcurrentFolderBtnの直後か、ダイアログのonShow内など、適切な場所に定義してください)
    function updateCurrentFolderButtonState() {
        var currentDocPath = null;
        var isPathValid = false;
        
        // 1. アクティブドキュメントのパスが有効かチェック (エラー回避を徹底)
        try {
            var docPath = app.activeDocument.path;
            if (docPath !== null && docPath !== undefined && docPath.exists) {
                 // さらに厳格に、選択フォルダとパスが同じでないかチェック
                if (selectedFolder.fsName !== docPath.fsName) {
                    currentDocPath = docPath;
                    isPathValid = true;
                }
            }
        } catch(e) {
            // パス取得でエラーが発生した場合（未保存など）、無効化される
            isPathValid = false;
        }

        // 2. ボタンを有効/無効に設定
        currentFolderBtn.enabled = isPathValid;
        
        if (!isPathValid) {
             // 無効化された理由をログ出力
             logMessage("「現在のフォルダへ」ボタン無効化: パスが無効 または 現在のフォルダと同じです。");
        }
    }
    
    // ★★★ 修正3: 初期化時にボタンの状態を設定する ★★★
    // updateCurrentFolderButtonState(); 
    // ↑この行は、dialog.onShow の中で呼び出すのが最善です。
    //   （UI要素が完全に作成された後でないと.enabledが正しく機能しない場合があるため）
    //   (念のため、currentFolderBtnの定義直後にも呼び出し、ロジックをダイアログのonShowにも追加します)
    updateCurrentFolderButtonState(); // 初期状態の設定

    // ★★★ 挿入開始: 一つ上のフォルダへボタン [Ver.317] ★★★
    var parentFolderBtn = folderGroup.add("button", undefined, "↑");
    parentFolderBtn.preferredSize.width = 10;
    parentFolderBtn.onClick = function() {
    logMessage("「一つ上のフォルダへ」ボタンクリック");
    var btnStartTime = new Date().getTime();
    
    // 現在のフォルダの親フォルダを取得
    var parentFolder = selectedFolder.parent;
    
    // 親フォルダが存在し、かつルートディレクトリ（親フォルダがない場合）でないことを確認
    if (parentFolder !== null && parentFolder.exists) {
        selectedFolder = parentFolder; // ① スクリプト全体で使用するフォルダ変数を更新
        
        var loadingInfo = showLoadingPalette(); // 読み込みパレットを表示
        try {
        updateFileListAndSort(true, loadingInfo.progressBar, loadingInfo.dialog); // フォルダ変更時はキャッシュを強制更新
        initializeFields(); // コンテキスト変更に伴い、初期フィールドを再設定
        } catch (e) {
        logMessage("「一つ上のフォルダへ」ボタン処理中にエラー: " + e.message);
        } finally {
        loadingInfo.dialog.close(); // 読み込みパレットを閉じる
        var btnEndTime = new Date().getTime();
        logMessage("「一つ上のフォルダへ」ボタン処理完了: " + (btnEndTime - btnStartTime) + "ms");
        }

        folderPathText.text = selectedFolder.fsName; // ② UI更新
        updateCurrentFolderButtonState(); // ★追加: 状態を更新
        updateNextFileNamePreview();
        // lastUsedFolderを更新
        saveHistory.lastUsedFolder = selectedFolder.fsName;
        saveSettings(allSettings);

        } else {
        // ルートディレクトリにいる場合や、親フォルダがアクセスできない場合
        alert("これ以上上のフォルダはありません。", "情報", false);
        logMessage("移動失敗: これ以上親フォルダが存在しません。");
        }
    };

    var folderBrowseBtn = folderGroup.add("button", undefined, "参照...");
    folderBrowseBtn.preferredSize.width = 60;

    folderBrowseBtn.onClick = function() {
        logMessage("「参照」ボタンクリック");
        var btnStartTime = new Date().getTime();
        var tempFolder = Folder.selectDialog("PSDファイルの保存先フォルダを選択してください");
        if (tempFolder) {
            selectedFolder = tempFolder;
            
            var loadingInfo = showLoadingPalette(); // 読み込みパレットを表示
            try {
                updateFileListAndSort(true, loadingInfo.progressBar, loadingInfo.dialog); // フォルダ変更時はキャッシュを強制更新
                initializeFields(); // コンテキスト変更に伴い、初期フィールドと_contextualBaseDigitsを再設定
            } catch (e) {
                    logMessage("「参照」ボタン処理中にエラー: " + e.message);
            } finally {
                loadingInfo.dialog.close(); // 読み込みパレットを閉じる
                var btnEndTime = new Date().getTime();
                logMessage("「参照」ボタン処理完了: " + (btnEndTime - btnStartTime) + "ms");
            }

            folderPathText.text = selectedFolder.fsName; // UI更新
            updateCurrentFolderButtonState(); // ★追加: 状態を更新
            updateNextFileNamePreview();
            // lastUsedFolderを更新
            saveHistory.lastUsedFolder = selectedFolder.fsName;
            saveSettings(allSettings);
        } else {
            logMessage("「参照」ボタン: フォルダ選択がキャンセルされました。");
        }
    };

    // --- ファイル一覧用の固定高さコンテナ ---
    // このコンテナが、残りの縦スペースを全て埋める役割を担う
    var fixedHeightContainer = dialog.add("group");
    fixedHeightContainer.orientation = "column";
    fixedHeightContainer.alignChildren = "fill";
    fixedHeightContainer.alignment = ["fill", "fill"]; // 横も縦もフィル
    fixedHeightContainer.spacing = 0;
    fixedHeightContainer.margins = 0;

    // fileListPanelを新しいコンテナの中に追加する
    var fileListPanel = fixedHeightContainer.add("panel", undefined, "フォルダ内のPSDファイル一覧");
    fileListPanel.orientation = "column"; 
    fileListPanel.alignChildren = "fill"; 
    fileListPanel.spacing = 8; 
    fileListPanel.margins = 10; 

    var listAndSortGroup = fileListPanel.add("group");
    listAndSortGroup.orientation = "row";
    listAndSortGroup.alignChildren = "top"; 
    listAndSortGroup.spacing = 5;
    listAndSortGroup.preferredSize.height = 375; // 高さを固定

    var fileListBox = listAndSortGroup.add("listbox", undefined, []);
    fileListBox.preferredSize.width = 500; 
    fileListBox.preferredSize.height = 375; // 高さを固定

    var sortBtnGroup = listAndSortGroup.add("group");
    sortBtnGroup.orientation = "column";
    sortBtnGroup.alignChildren = "top"; 

    var sortOrderBtn = sortBtnGroup.add("button", undefined, currentSortSetting.isAscending ? "↑ 昇順" : "↓ 降順");

    sortOrderBtn.preferredSize.width = 70;
    sortOrderBtn.onClick = function() {
        logMessage("「昇順/降順」ボタンクリック");
        var btnStartTime = new Date().getTime();
        currentSortSetting.isAscending = !currentSortSetting.isAscending;
        this.text = currentSortSetting.isAscending ? "↑ 昇順" : "↓ 降順";
        saveSettings(allSettings);
        
        var loadingInfo = showLoadingPalette(); // 読み込みパレットを表示
        try {
            updateFileListAndSort(false, loadingInfo.progressBar, loadingInfo.dialog); // ソート順変更時はキャッシュは更新しない
        } catch (e) {
            logMessage("「昇順/降順」ボタン処理中にエラー: " + e.message);
        } finally {
            loadingInfo.dialog.close(); // 読み込みパレットを閉じる
            var btnEndTime = new Date().getTime();
            logMessage("「昇順/降順」ボタン処理完了: " + (btnEndTime - btnStartTime) + "ms");
        }
    };
    
    // ファイル一覧の更新ボタン
    var refreshButton = sortBtnGroup.add("button", undefined, "更新");
    refreshButton.preferredSize.width = 70;

    refreshButton.onClick = function() {
        logMessage("「更新」ボタンクリック");
        var btnStartTime = new Date().getTime();
        // 読み込みパレットを表示して更新処理を実行
        var loadingInfo = showLoadingPalette();
        try {
            updateFileListAndSort(true, loadingInfo.progressBar, loadingInfo.dialog); // 強制更新
            initializeFields(); // コンテキスト変更に伴い、初期フィールドと_contextualBaseDigitsを再設定
        } catch (e) {
            logMessage("「更新」ボタン処理中にエラー: " + e.message);
        } finally {
            loadingInfo.dialog.close();
            var btnEndTime = new Date().getTime();
            logMessage("「更新」ボタン処理完了: " + (btnEndTime - btnStartTime) + "ms");
        }
        updateNextFileNamePreview(); // プレビューも更新
    };

    // リネームボタン
    var renameButton = sortBtnGroup.add("button", undefined, "リネーム");
    renameButton.preferredSize.width = 70;
    renameButton.onClick = function() {
        logMessage("「リネーム」ボタンクリック");
        var btnStartTime = new Date().getTime();
        if (fileListBox.selection === null) {
            alert("リネームするファイルを選択してください。", "エラー", true);
            logMessage("リネームエラー: ファイルが選択されていません。");
            return;
        }

        var selectedFile = fileListBox.selection.file;
        var currentFileName = decodeURIComponent(selectedFile.name);
        var currentNameWithoutExt = currentFileName.replace(/\.psd$/i, '');
        var newNameWithoutExt = prompt("新しいファイル名を入力してください (拡張子なし):", currentNameWithoutExt);

        if (newNameWithoutExt === null || trimString(newNameWithoutExt) === "") {
            // ユーザーがキャンセルしたか、空の文字列を入力した場合
            logMessage("リネームキャンセル: 新しいファイル名が入力されませんでした。");
            return;
        }
        
        var newFileNameWithExt = trimString(newNameWithoutExt) + ".psd";
        var newFilePath = new File(selectedFile.parent.fsName + "/" + newFileNameWithExt);

        // リネーム元とリネーム先が同じファイルパスの場合、何もしない
        if (selectedFile.fsName === newFilePath.fsName) {
            logMessage("リネームスキップ: 元のファイル名と同じです。");
            return;
        }

        if (newFilePath.exists) {
            // 既に同名のファイルが存在する場合、上書きはできないのでエラーとする
            alert("指定されたファイル名 \"" + decodeURIComponent(newFilePath.name) + "\" は既に存在します。上書きはできません。", "リネーム失敗", true);
            logMessage("リネームエラー: 指定されたファイル名が既に存在します: " + decodeURIComponent(newFilePath.name));
            return;
        }

        try {
            // 現在開いているドキュメントがリネーム対象の場合、一度閉じてからリネームし、再度開く
            var wasOpen = false;
            if (app.activeDocument.fullName && app.activeDocument.fullName.fsName === selectedFile.fsName) {
                app.activeDocument.close(SaveOptions.DONOTSAVECHANGES); // 変更を保存せずに閉じる
                wasOpen = true;
                logMessage("リネーム対象ファイルがアクティブドキュメントだったため一時的に閉じました。");
            }

            var renameSuccess = selectedFile.rename(newFileNameWithExt);
            
            if (renameSuccess) {
                logMessage("ファイルリネーム成功: " + decodeURIComponent(selectedFile.name) + " -> " + decodeURIComponent(newFileNameWithExt));
                // リネーム後にファイルリストを強制更新
                var loadingInfo = showLoadingPalette();
                try {
                    updateFileListAndSort(true, loadingInfo.progressBar, loadingInfo.dialog);
                } finally {
                    loadingInfo.dialog.close();
                }
                // もし開いていたファイルであれば、リネームされたファイルを開き直す
                if (wasOpen) {
                    app.open(newFilePath);
                    logMessage("リネームされたファイルを再度開きました。");
                }
            } else {
                alert("ファイル名の変更に失敗しました。", "リネーム失敗", true);
                logMessage("ファイルリネーム失敗: " + decodeURIComponent(selectedFile.name));
            }
        } catch (e) {
            alert("ファイル名の変更中にエラーが発生しました:\n" + e.message, "エラー", true);
            logMessage("ファイルリネーム中にエラー: " + e.message);
        } finally {
            var btnEndTime = new Date().getTime();
            logMessage("「リネーム」ボタン処理完了: " + (btnEndTime - btnStartTime) + "ms");
        }
    };

    // ★★★ 挿入開始: ファイル削除ボタン [Ver.316] ★★★
    var deleteButton = sortBtnGroup.add("button", undefined, "削除"); // sortBtnGroupに追加
    deleteButton.preferredSize.width = 70;
    
    deleteButton.onClick = function() {
        logMessage("「選択ファイルを削除」ボタンクリック");
        if (!fileListBox.selection) {
            alert("削除するファイルを選択してください。", "エラー", true);
            logMessage("削除エラー: ファイルが選択されていません。");
            return;
        }

        // 選択されたリストアイテムからFileオブジェクトを取得
        var selectedFile = fileListBox.selection.file; 
        
        // 削除確認
        if (!confirm("ファイル \"" + decodeURIComponent(selectedFile.name) + "\" を完全に削除してもよろしいですか？\nこの操作は元に戻せません。", false, "ファイル削除の確認")) {
            logMessage("ファイル削除キャンセル: ユーザーによりキャンセルされました。");
            return;
        }

        var btnStartTime = new Date().getTime();
        var loadingInfo = showLoadingPalette("ファイルを削除中..."); // 読み込みパレットを表示

        try {
            // ファイルの削除実行
            if (selectedFile.remove()) {
                logMessage("ファイル削除成功: " + decodeURIComponent(selectedFile.name));
                // ファイルリストの再構築とUI更新
                // 強制更新(true)でファイルリストを再読み込み
                updateFileListAndSort(true, loadingInfo.progressBar, loadingInfo.dialog);
                updateNextFileNamePreview();
                // alert("ファイル \"" + decodeURIComponent(selectedFile.name) + "\" を削除しました。", "削除完了", false);
            } else {
                alert("ファイル \"" + decodeURIComponent(selectedFile.name) + "\" の削除に失敗しました。\n権限を確認してください。", "削除失敗", true);
                logMessage("ファイル削除失敗: remove()がfalseを返しました: " + decodeURIComponent(selectedFile.name));
            }
        } catch (e) {
            alert("ファイル削除中に予期せぬエラーが発生しました: " + e.message, "削除エラー", true);
            logMessage("ファイル削除中にエラー: " + e.message);
        } finally {
            loadingInfo.dialog.close(); // 読み込みパレットを閉じる
            var btnEndTime = new Date().getTime();
            logMessage("「選択ファイルを削除」ボタン処理完了: " + (btnEndTime - btnStartTime) + "ms");
        }
    };

    // ファイル総数表示の幅を調整
    // 総ファイル数と同一接頭辞ファイル数を並べるためのグループ
    var fileStatsGroup = fileListPanel.add("group");
    fileStatsGroup.orientation = "row";
    fileStatsGroup.alignChildren = "center";
    fileStatsGroup.spacing = 10; // 2つのテキスト間のスペース
    fileStatsGroup.alignment = "left"; // パネル内で左寄せ

    var fileCountText = fileStatsGroup.add("statictext", undefined, "総ファイル数: 0");
    fileCountText.preferredSize.width = 150; // 幅を広げて3桁以上に対応

    // 同一接頭辞を持つファイル数表示
    var prefixCountText = fileStatsGroup.add("statictext", undefined, "同一接頭辞ファイル数: 0");
    prefixCountText.preferredSize.width = 250;


    // --- 連番設定 ---
    var sequencePanel = dialog.add("panel", undefined, "連番設定");
    sequencePanel.orientation = "column"; // パネルは縦方向の要素を保持
    sequencePanel.alignChildren = "fill";
    sequencePanel.spacing = 4; // 行間を調整 (8から4へ)
    sequencePanel.margins = 10;
    sequencePanel.alignment = ["fill", "top"]; // 横はフィル、縦は上揃えに固定

    var commonInputWidth = 180; 
    var seqNumInputWidth = 60; 
    var branchColumnWidth = 180; // 枝番入力グループの幅に合わせるための共通幅

    // 1. ラベル行
    var labelsRow = sequencePanel.add("group");
    labelsRow.orientation = "row";
    labelsRow.alignChildren = "fill";
    labelsRow.spacing = 5;
    labelsRow.alignment = "fill";
    labelsRow.add("statictext", [0,0,commonInputWidth,20], "接頭辞:");
    labelsRow.add("statictext", [0,0,seqNumInputWidth,20], "連番:");
    labelsRow.add("statictext", [0,0,15,20], "_"); // アンダースコアのラベル
    labelsRow.add("statictext", [0,0,commonInputWidth,20], "グループ名:");
    labelsRow.add("statictext", [0,0,branchColumnWidth,20], "枝番:"); // 枝番ラベルの幅を調整


    // 2. 入力フィールド行 (フォーカス順を考慮して要素を直接追加)
    var inputFieldsRow = sequencePanel.add("group");
    inputFieldsRow.orientation = "row";
    inputFieldsRow.alignChildren = "center";
    inputFieldsRow.spacing = 5;
    inputFieldsRow.alignment = "fill";

    var prefixInput = inputFieldsRow.add("edittext", undefined, "");
    prefixInput.preferredSize.width = commonInputWidth;
    
    var seqNumInput = inputFieldsRow.add("edittext", undefined, "");
    seqNumInput.preferredSize.width = seqNumInputWidth; 

    var underscoreText = inputFieldsRow.add("statictext", undefined, "_");
    underscoreText.alignment = ["left", "center"]; 
    underscoreText.preferredSize.width = 15; 
    underscoreText.graphics.font = ScriptUI.newFont("Arial", "REGULAR", 12); 

    var groupNameInput = inputFieldsRow.add("edittext", undefined, "");
    groupNameInput.preferredSize.width = commonInputWidth;
    groupNameInput.active = true; // 初期フォーカスをグループ名入力に設定

    var branchInputLineGroup = inputFieldsRow.add("group"); // 枝番入力とその関連要素をまとめる
    branchInputLineGroup.orientation = "row";
    branchInputLineGroup.alignChildren = "center";
    branchInputLineGroup.spacing = 5; 
    
    // ドロップダウンリストを枝番入力の前に移動
    // ハイフンの表示を「- 」に変更
    var branchSeparatorDropdown = branchInputLineGroup.add("dropdownlist", undefined, ["_", "- ", "(なし)"]); 
    branchSeparatorDropdown.preferredSize.width = 40; 

    var branchNumberInput = branchInputLineGroup.add("edittext", undefined, ""); 
    branchNumberInput.characters = 10; 
    branchNumberInput.preferredSize.width = 140; 
    
    branchInputLineGroup.add("statictext", undefined, ".psd");


    // 3. 履歴・自動チェックボックス行 (フォーカス順を考慮して要素を直接追加)
    var historiesAndAutoCheckboxRow = sequencePanel.add("group"); // グループ名を変更
    historiesAndAutoCheckboxRow.orientation = "row";
    historiesAndAutoCheckboxRow.alignChildren = "top"; // ドロップダウンリストの高さに合わせる
    historiesAndAutoCheckboxRow.spacing = 5;
    historiesAndAutoCheckboxRow.alignment = "fill";

    // 接頭辞履歴
    var prefixHistoryList = historiesAndAutoCheckboxRow.add("dropdownlist", undefined, []); 
    prefixHistoryList.preferredSize.width = commonInputWidth;
    prefixHistoryList.alignment = "fill";

    // 自動チェックボックス (連番入力の真下に配置)
    var seqNumModeCheckbox = historiesAndAutoCheckboxRow.add("checkbox", undefined, "自動"); 
    seqNumModeCheckbox.value = true; 
    seqNumModeCheckbox.alignment = "left"; 
    seqNumModeCheckbox.preferredSize.width = 80; // 自動チェックボックスの幅を80に固定

    // グループ名履歴
    var groupNameHistoryList = historiesAndAutoCheckboxRow.add("dropdownlist", undefined, []); 
    groupNameHistoryList.preferredSize.width = commonInputWidth;
    groupNameHistoryList.alignment = "fill";
    
    // 枝番入力欄のスペースを埋めるためのプレースホルダー (unchanged)
    historiesAndAutoCheckboxRow.add("statictext", [0,0,branchColumnWidth,20], ""); 

    // 4. 桁数行 (グループ名履歴の次に改行して表示、桁数のみ)
    var digitsRow = sequencePanel.add("group"); // グループ名を変更
    digitsRow.orientation = "row";
    digitsRow.alignChildren = "center";
    digitsRow.spacing = 5;
    digitsRow.alignment = "left"; // この行は左寄せ

    digitsRow.add("statictext", undefined, "桁数:"); 
    var digitsInput = digitsRow.add("dropdownlist", undefined, ["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    digitsInput.preferredSize.width = 40; 
    digitsInput.selection = 3; 

    // 既存の設定を反映
    // 読み込み時に正しい選択肢を設定 (表示は「- 」、内部は半角ハイフン「-」)
    if (saveHistory.branchSeparator === "-") {
        branchSeparatorDropdown.selection = 1; // "- " を選択
    } else if (saveHistory.branchSeparator === "none") {
        branchSeparatorDropdown.selection = 2; // "(なし)" を選択
    } else {
        branchSeparatorDropdown.selection = 0; // デフォルトは"_"
    }

    // branchSeparatorDropdownのonChangeハンドラを一時保存
    var originalBranchSeparatorDropdownOnChange = function() {
        var selectedSeparatorText = this.selection.text;
        if (selectedSeparatorText === "(なし)") { // "(なし)" を選択した場合
            allSettings.save.branchSeparator = "none";
        } else if (selectedSeparatorText === "- ") { // 半角ハイフンとスペース「- 」を選択した場合
            allSettings.save.branchSeparator = "-"; // 保存は半角ハイフン "-" で行う
        } else { // "_" を選択した場合
            allSettings.save.branchSeparator = "_"; // 保存は半角アンダースコア "_" で行う
        }
        saveSettings(allSettings); // 設定を保存
        isBranchSeparatorManuallySet = true; // ユーザーが手動で設定したことをマーク
        updateNextFileNamePreview();
        this.parent.layout.layout(true); // 親グループの再描画を強制
    };
    branchSeparatorDropdown.onChange = originalBranchSeparatorDropdownOnChange; // 初期設定


    // --- 連番入力欄とモード切り替え (項目7, 21, 29) ---
    seqNumInput.onChanging = function() {
        var rawInput = this.text;
        var isValidSeqNum = rawInput.match(/^\d+$/);
        var isTooLong = rawInput.length > 9;

        // 自動モード中にユーザーが入力したら手動モードに切り替える
        if (seqNumModeCheckbox.value === true && isCustomSeqNumMode === false) { // 自動モードONで、かつ自動モード中の場合
            seqNumModeCheckbox.value = false; // チェックボックスをOFFにする (手動モードへ)
            isCustomSeqNumMode = true; // 手動モードフラグをON
            // digitsInputの手動編集フラグと_manualSetDigitsValueはここでリセットしない
            // ユーザーがdigitsInputを操作している可能性を考慮
        }

        if (rawInput === "") {
            this.graphics.font = ScriptUI.newFont("Arial", "REGULAR", 12); // 空の場合は通常フォント
        } else if (isValidSeqNum && !isTooLong) {
            this.graphics.font = ScriptUI.newFont("Arial", "REGULAR", 12); // 有効な数字かつ9桁以内の場合は通常フォント
        } else {
            this.graphics.font = ScriptUI.newFont("Arial", "BOLD", 12); // 無効な入力または10文字以上の場合は太字
        }
        updateNextFileNamePreview();
    };

    // チェックボックスのonClickイベントハンドラを定義
    seqNumModeCheckbox.onClick = function() {
        logMessage("連番自動/手動チェックボックスクリック: " + (this.value ? "自動" : "手動"));
        if (this.value === true) { // チェックボックスがONになった場合 (自動モードへ)
            isCustomSeqNumMode = false; // 自動モードフラグをOFF
            // 自動モードに戻る際に、seqNumInputを自動生成連番にリセット
            var tempNextInfo = getNextSequentialInfo(selectedFolder, prefixInput.text, autoModeDigitsOnEntry, false); 
            seqNumInput.text = String(tempNextInfo.nextNumber); 

            // digitsInputの手動編集フラグと_manualSetDigitsValueをリセット
            isDigitsInputManuallyEdited = false;
            _manualSetDigitsValue = 0;

        } else { // チェックボックスがOFFになった場合 (手動モードへ)
            isCustomSeqNumMode = true; // 手動モードフラグをON
            // seqNumInputの現在の値は維持される
            // digitsInputの手動編集フラグと_manualSetDigitsValueはリセットしない
        }
        updateNextFileNamePreview(); // プレビューと入力欄の状態を更新
    };


    // digitsInputのonChangeイベントハンドラを定義
    digitsInput.onChange = function() { 
        logMessage("桁数ドロップダウン変更: " + this.selection.text);
        var selectedValue = parseInt(this.selection.text, 10);
        
        // リストボックスなので、選択された値は常に有効 (1-9)
        // isDigitsInputManuallyEdited は true に設定
        isDigitsInputManuallyEdited = true; 
        _manualSetDigitsValue = selectedValue; // 手動で選択された値を_manualSetDigitsValueに記憶

        updateNextFileNamePreview();
        this.parent.layout.layout(true); // 親グループの再描画を強制
    };


    // --- プレビュー ---
    var previewPanel = dialog.add("panel", undefined, "次の保存ファイル名");
    previewPanel.alignment = "fill";
    var nextFileNameText = previewPanel.add("statictext", undefined, "", {justify: 'center'});
    nextFileNameText.alignment = "fill";

    // --- 追加保存先 ---
    var additionalSaveGroup = dialog.add("group");
    additionalSaveGroup.orientation = "column";
    additionalSaveGroup.alignChildren = "fill";
    additionalSaveGroup.spacing = 5;
    additionalSaveGroup.margins = [0, 10, 0, 0];
    additionalSaveGroup.alignment = ["fill", "bottom"]; // 横はフィル、縦は下揃えに固定

    var saveToAdditionalCheckbox = additionalSaveGroup.add("checkbox", undefined, "指定した別のディレクトリにも保存する");
    saveToAdditionalCheckbox.value = saveHistory.saveToAdditionalFolder; 

    var additionalFolderSubGroup = additionalSaveGroup.add("group");
    additionalFolderSubGroup.orientation = "row";
    additionalFolderSubGroup.alignChildren = "center";
    additionalFolderSubGroup.spacing = 5;
    
    additionalFolderSubGroup.add("statictext", undefined, "追加保存先:");
    var additionalFolderPathText = additionalFolderSubGroup.add("edittext", undefined, "", { readonly: true }); 
    additionalFolderPathText.preferredSize.width = 420;
    additionalFolderPathText.alignment = ["fill", "center"]; 
    var additionalFolderBrowseBtn = additionalFolderSubGroup.add("button", undefined, "参照...");
    additionalFolderBrowseBtn.onClick = function() {
        logMessage("追加保存先「参照」ボタンクリック");
        var btnStartTime = new Date().getTime();
        var tempFolder = Folder.selectDialog("追加の保存先を選択");
        if (tempFolder) {
            additionalFolderPathText.text = tempFolder.fsName;
            allSettings.save.additionalFolderPath = tempFolder.fsName; // 設定を更新
            saveSettings(allSettings); // 設定を保存
            logMessage("追加保存先フォルダ設定: " + tempFolder.fsName);
        } else {
            logMessage("追加保存先フォルダ選択キャンセル。");
        }
        var btnEndTime = new Date().getTime();
        logMessage("追加保存先「参照」ボタン処理完了: " + (btnEndTime - btnStartTime) + "ms");
    };

    var toggleAdditionalFolderUI = function() {
        additionalFolderSubGroup.enabled = saveToAdditionalCheckbox.value;
    };

    saveToAdditionalCheckbox.onClick = function() {
        logMessage("追加保存チェックボックスクリック: " + (this.value ? "ON" : "OFF"));
        toggleAdditionalFolderUI();
        // チェックボックスの状態変更時に即座にJSONに保存
        allSettings.save.saveToAdditionalFolder = saveToAdditionalCheckbox.value;
        saveSettings(allSettings);
    };
    toggleAdditionalFolderUI();


    // parseFileName関数はextractComponentsで置き換え
    function parseFileName(fileName) {
        var components = extractComponents(fileName);
        return {
            prefix: components.prefix,
            group: components.group,
            branch: components.branch
        };
    }

    var updateNextFileNamePreview = function() {
        var previewStartTime = new Date().getTime();
        var currentPrefix = prefixInput.text;
        
        // 1. まず、次の連番の情報を取得（ここでは仮のdigitsでOK）
        var tempNextInfo = getNextSequentialInfo(selectedFolder, currentPrefix, 4, branchNumberInput.text.length > 0);
        var nextSeqNumActualLength = String(tempNextInfo.nextNumber).length;

        // 2. finalPaddingDigitsを計算
        var finalPaddingDigits = calculateFinalPaddingDigits(
            isCustomSeqNumMode,
            seqNumInput.text,
            parseInt(digitsInput.selection.text, 10),
            nextSeqNumActualLength,
            _contextualBaseDigits,
            _manualSetDigitsValue,
            isDigitsInputManuallyEdited
        );
        
        // 3. digitsInputのUIを更新（自動モードでは強制しないため、このブロックは削除）
        // ただし、プレビューの更新ロジックはfinalPaddingDigitsを反映する必要がある

        // 4. getNextSequentialInfoを正しいfinalPaddingDigitsで再度呼び出す
        var nextInfo = getNextSequentialInfo(selectedFolder, currentPrefix, finalPaddingDigits, branchNumberInput.text.length > 0);

        // B. 実際に使用される連番の文字列（actualSeqNum）の決定ロジック
        var previewSeqNum;
        if (seqNumModeCheckbox.value === false) { // チェックボックスがOFF (手動モード)
            
            var rawInput = seqNumInput.text;
            var num = parseInt(rawInput, 10);
            var currentSeqNumLengthForPreview = String(num).length;

            if (rawInput === "") { // Case 1: seqNumInput is empty
                seqNumInput.graphics.font = ScriptUI.newFont("Arial", "REGULAR", 12);
                previewSeqNum = ""; // プレビューに連番を含めない
            } else if (!rawInput.match(/^\d+$/) || currentSeqNumLengthForPreview > 9) { // Case 2: Invalid (non-numeric or too long)
                seqNumInput.graphics.font = ScriptUI.newFont("Arial", "BOLD", 12); // 太字警告
                previewSeqNum = nextInfo.paddedNumber; // 無効値として扱い、自動モードの連番をプレビュー
            } else { // Case 3: Valid number (1-9 digits)
                seqNumInput.graphics.font = ScriptUI.newFont("Arial", "REGULAR", 12);
                
                previewSeqNum = (Array(finalPaddingDigits + 1).join("0") + String(num)).slice(-finalPaddingDigits);
            }
        } else { // チェックボックスがON (自動モード)
            seqNumInput.graphics.font = ScriptUI.newFont("Arial", "REGULAR", 12); // フォントをリセット
            
            // Bug6修正: 自動モードの連番入力欄はパディングなしの数値
            seqNumInput.text = String(nextInfo.nextNumber); 
            previewSeqNum = nextInfo.paddedNumber; // プレビューはパディングされた連番を維持
        }

        var previewFileName = currentPrefix; // 接頭辞から開始
        if (previewSeqNum !== "") { // 連番が空でない場合のみ追加
            previewFileName += previewSeqNum;
        }
        // グループ名が設定されている場合のみアンダースコアを追加
        if (groupNameInput.text) {
            previewFileName += "_" + groupNameInput.text;
        }
        
        // 枝番の区切り文字をsettingsから取得して適用
        if (branchNumberInput.text && branchNumberInput.text.length > 0) {
            var separator;
            // プレビューではUIの現在の選択を優先する (JSON保存値ではない)
            if (branchSeparatorDropdown.selection.text === "(なし)") {
                separator = "none";
            } else if (branchSeparatorDropdown.selection.text === "- ") {
                separator = "-";
            } else {
                separator = "_";
            }

            if (separator === "none") {
                previewFileName += branchNumberInput.text; // 区切り文字なし
            } else {
                previewFileName += separator + branchNumberInput.text; // _ または - を使用
            }
        }

        nextFileNameText.graphics.font = ScriptUI.newFont("Arial", "REGULAR", 12); // フォントサイズを12ptに固定
        if (branchNumberInput.text.length > 0) { // 枝番が使用されている場合は太字にする
            nextFileNameText.graphics.font = ScriptUI.newFont("Arial", "BOLD", 12);
        } else {
            nextFileNameText.graphics.font = ScriptUI.newFont("Arial", "REGULAR", 12);
        }

        nextFileNameText.text = previewFileName + ".psd";
        
        // 同一接頭辞を持つファイル数を更新 - _cachedProcessedFiles を使用
        var count = 0;
        for (var i = 0; i < _cachedProcessedFiles.length; i++) {
            if (_cachedProcessedFiles[i].components.prefix === currentPrefix) {
                count++;
            }
        }
        prefixCountText.text = "同一接頭辞ファイル数: " + count;
        var previewEndTime = new Date().getTime();
        logMessage("プレビュー更新完了: " + (previewEndTime - previewStartTime) + "ms");
    };

    // populateHistoryList を updateDropdownList にリファクタリング
    // input パラメータを削除し、currentTextToSelect を直接渡すように変更
    function updateHistoryList(newItem, itemsArray) {
        var trimmedNewItem = trimString(newItem);
        if (trimmedNewItem === "(空白)") { // "(空白)" は履歴に保存しない
            return itemsArray;
        }
        // 既存のアイテムを削除
        for (var i = itemsArray.length - 1; i >= 0; i--) {
            if (trimString(itemsArray[i]) === trimmedNewItem) {
                itemsArray.splice(i, 1);
            }
        }
        // 新しいアイテムを先頭に追加
        itemsArray.unshift(trimmedNewItem);
        // 最大項目数に制限
        if (itemsArray.length > MAX_HISTORY_ITEMS) {
            itemsArray.length = MAX_HISTORY_ITEMS;
        }
        return itemsArray;
    }

    function updateDropdownList(listControl, itemsArray, currentTextToSelect) {
        // listControlが有効なオブジェクトで、かつremoveAllメソッドを持つことを確認
        if (!listControl || typeof listControl.removeAll !== 'function') {
            return;
        }
        listControl.removeAll();
        listControl.add("item", "(空白)");
        for (var i = 0; i < itemsArray.length; i++) {
            if(itemsArray[i]) listControl.add("item", itemsArray[i]);
        }
        listControl.selection = 0; // デフォルトで(空白)を選択
        for (var i = 1; i < listControl.items.length; i++) {
            // 比較時にtrimStringを使用
            if (trimString(listControl.items[i].text) === trimString(currentTextToSelect)) { // 現在の入力値と一致するものを選択
                listControl.selection = i;
                break;
            }
        }
    }
    
    var onHistoryChange = function(list, input) {
        if (list.selection) {
            // UIに設定する際もtrimStringを使用
            input.text = trimString(list.selection.text === "(空白)" ? "" : list.selection.text);
        }
        updateNextFileNamePreview();
    };

    prefixInput.onChanging = updateNextFileNamePreview;
    groupNameInput.onChanging = updateNextFileNamePreview;
    branchNumberInput.onChanging = updateNextFileNamePreview; 
    prefixHistoryList.onChange = function(){ onHistoryChange(this, prefixInput); };
    groupNameHistoryList.onChange = function(){ onHistoryChange(this, groupNameInput); };


    /**
     * ファイルリストを更新し、ソートします。
     * @param {boolean} forceRefresh - trueの場合、キャッシュを無視してファイルシステムから強制的に読み込みます。
     * @param {Progressbar} [progressBar] - 進捗バーのオブジェクト（オプション）
     * @param {Window} [loadingPalette] - 読み込みパレットのオブジェクト（オプション）
     */
    var updateFileListAndSort = function(forceRefresh, progressBar, loadingPalette) {
        var funcStartTime = new Date().getTime();
        // selectedFolderが有効なフォルダであることを確認
        if (!(selectedFolder instanceof Folder) || !selectedFolder.exists) {
            fileListBox.removeAll();
            fileCountText.text = "総ファイル数: 0 (フォルダ無効)";
            _cachedPsdFiles = []; // キャッシュをクリア
            _cachedProcessedFiles = []; // 解析済みキャッシュもクリア
            _currentCachedFolderPath = ""; // キャッシュパスをクリア
            if (progressBar) progressBar.value = 100;
            if (loadingPalette) loadingPalette.update();
            logMessage("updateFileListAndSort: 無効なフォルダのため処理スキップ。");
            return;
        }

        // フォルダが変わった場合、または強制リフレッシュが要求された場合にのみファイルシステムから読み込む
        if (forceRefresh || selectedFolder.fsName !== _currentCachedFolderPath) {
            logMessage("ステップ1: PSDファイル読み込み開始 (forceRefresh=" + forceRefresh + ", folderChanged=" + (selectedFolder.fsName !== _currentCachedFolderPath) + ")");
            var startTimeStep = new Date().getTime();
            _cachedPsdFiles = selectedFolder.getFiles("*.psd"); // Raw File objects
            var endTimeStep = new Date().getTime();
            logMessage("ステップ1: PSDファイル読み込み完了 (" + _cachedPsdFiles.length + "ファイル): " + (endTimeStep - startTimeStep) + "ms");

            // Process files and store in _cachedProcessedFiles
            logMessage("ステップ2: ファイル名デコードとコンポーネント抽出開始");
            startTimeStep = new Date().getTime();
            _cachedProcessedFiles = []; // Clear previous processed cache
            var totalFilesForProcessing = _cachedPsdFiles.length;
            for (var i = 0; i < totalFilesForProcessing; i++) {
                var fileName = decodeURIComponent(_cachedPsdFiles[i].name);
                var components = extractComponents(fileName);
                _cachedProcessedFiles.push({
                    name: fileName,
                    file: _cachedPsdFiles[i],
                    components: components
                });
                if (progressBar && totalFilesForProcessing > 0) {
                    var progress = 5 + (i / totalFilesForProcessing) * 45;
                    progressBar.value = Math.min(progress, 50);
                    if (loadingPalette) loadingPalette.update();
                }
            }
            endTimeStep = new Date().getTime();
            logMessage("ステップ2: ファイル名デコードとコンポーネント抽出、準備完了: " + (endTimeStep - startTimeStep) + "ms");

            _currentCachedFolderPath = selectedFolder.fsName; // キャッシュパスを更新

        } else {
            logMessage("ステップ1&2: キャッシュされたファイルリストと解析済みデータを使用 (I/Oスキップ)");
            if (progressBar) {
                progressBar.value = 50; // キャッシュからの読み込みの場合も少し進捗を表示
                if (loadingPalette) loadingPalette.update();
            }
        }

        var filesToDisplay = _cachedProcessedFiles; // Use this for sorting and listbox population

        // 3. 自然順ソート (三段階ソートの呼び出し)
        logMessage("ステップ3: 自然順ソート開始 (三段階ソート)");
        var startTimeStep = new Date().getTime();
        filesToDisplay = performThreeStageSort(filesToDisplay); // 三段階ソートを実行
        var endTimeStep = new Date().getTime();
        logMessage("ステップ3: 自然順ソート完了 (" + filesToDisplay.length + "アイテム): " + (endTimeStep - startTimeStep) + "ms");

        // ソート順の適用 (昇順/降順)
        if (!currentSortSetting.isAscending) {
            filesToDisplay.reverse();
        }


        // 4. リストボックスの再構築と描画
        logMessage("ステップ4: ファイルリストボックス再構築と描画開始");
        startTimeStep = new Date().getTime();
        fileListBox.visible = false; // UI更新前に非表示にする
        fileListBox.removeAll();
        var totalItemsToDisplay = filesToDisplay.length;
        for (var i = 0; i < totalItemsToDisplay; i++) {
            var item = fileListBox.add("item", truncateFileName(filesToDisplay[i].name, 80));
            item.file = filesToDisplay[i].file; // Attach the original File object
            item.components = filesToDisplay[i].components; // Attach components here for easy access
            if (progressBar && totalItemsToDisplay > 0) {
                var progress = 50 + (i / totalItemsToDisplay) * 50;
                progressBar.value = Math.min(progress, 100);
                if (loadingPalette) loadingPalette.update();
            }
        }
        fileListBox.visible = true; // UI更新後に再表示する
        endTimeStep = new Date().getTime();
        logMessage("ステップ4: ファイルリストボックス再構築と描画完了: " + (endTimeStep - startTimeStep) + "ms");

        // 最終的に100%に設定
        if (progressBar) {
            progressBar.value = 100;
            if (loadingPalette) loadingPalette.update();
        }

        fileCountText.text = "総ファイル数: " + filesToDisplay.length;
        var funcEndTime = new Date().getTime();
        logMessage("updateFileListAndSort関数完了: " + (funcEndTime - funcStartTime) + "ms");

        // ソート統計カウンターをリセット
        // _fastPathCount = 0;
        // _normalPathCount = 0;
        // _lightSortPathCount = 0;
    };
    
    // 初期表示とリスト選択解除時のための関数
    function initializeFields() {
        var initFieldsStartTime = new Date().getTime();
        
        var currentDoc = app.activeDocument;
        var originalDocPathExists = false;
        var docPathFsName = null;
        
        // ★★★ 修正1: エラー回避のためのTry-Catchによる安全なパスチェック ★★★[v315]
        try {
            // app.activeDocument.pathへのアクセスはtry-catchで完全にガードする
            if (currentDoc.path && currentDoc.path.exists) {
                originalDocPathExists = true;
                docPathFsName = currentDoc.path.fsName;
            }
        } catch (e) {
            // エラー（8103など）が発生した場合、originalDocPathExistsはfalseのまま
            logMessage("initializeFieldsでパスチェックエラーを捕捉。未保存として扱います。: " + e.message);
        }

        var activeDocInfo = extractComponents(currentDoc.name);
        // グループ名履歴を考慮して枝番をグループ名に優先させる処理
        var processedActiveDocInfo = processComponentsForUI(activeDocInfo, saveHistory.groupNames);
        
        // 接頭辞の初期設定ロジック
        // var originalDocPathExists = ... (元の行は上のブロックで置き換え済み)

        // ★★★ 修正2: 接頭辞決定ロジック - JSON優先と安全なフラグ使用 ★★★[v315]
        if (originalDocPathExists && selectedFolder.fsName !== docPathFsName) { 
            // 保存先フォルダと現在のドキュメントのフォルダが異なる場合、json履歴を活かす
            prefixInput.text = saveHistory.prefix;
        } else if (originalDocPathExists) { 
            // 同じフォルダの場合、現在のファイルの接頭辞を活かす
            prefixInput.text = processedActiveDocInfo.prefix; 
        } else {
            // originalDoc.pathが存在しない場合（未保存、またはエラー回避）は履歴の接頭辞を使う
            prefixInput.text = saveHistory.prefix; // ★未保存時はJSON履歴を優先
        }
        
        groupNameInput.text = trimString(processedActiveDocInfo.group);
        // 枝番の自動入力は行わない (ユーザー要望)
        branchNumberInput.text = ""; 

        // ★★★ 修正3: _contextualBaseDigits設定 - JSON履歴のDigits優先 ★★★[v315]
        // Set _contextualBaseDigits based on active document's seqNum
        if (processedActiveDocInfo.seqNum && processedActiveDocInfo.seqNum.match(/^\d+$/)) {
            _contextualBaseDigits = Math.min(processedActiveDocInfo.seqNum.length, 9); // ドキュメントに連番があればその桁数
        } else {
            _contextualBaseDigits = saveHistory.digits; // 連番がなければJSON履歴の桁数（要望通り）
        }
        
        /* 参照フォルダに引っ張られるのを防止 [v314]
        // digitsInput (リストボックス) の選択を更新
        for (var i = 0; i < digitsInput.items.length; i++) {
            if (parseInt(digitsInput.items[i].text, 10) === _contextualBaseDigits) {
                digitsInput.selection = i;
                break;
            }
        }
        digitsInput.parent.layout.layout(true); // 親グループの再描画を強制
        */

        // ★★★ 修正4: digitsInputの初期設定（コメントアウトブロックの下に追記） ★★★[v315]
        if (digitsInput.selection === null) {
            // UIが未選択（初回など）の場合のみ、_contextualBaseDigits（JSON履歴の値）をUIに適用する
            var initialDigits = (_contextualBaseDigits > 0) ? _contextualBaseDigits : saveHistory.digits; 
            
            for (var i = 0; i < digitsInput.items.length; i++) {
                if (parseInt(digitsInput.items[i].text, 10) === initialDigits) {
                    digitsInput.selection = i;
                    break;
                }
            }
        }

        // branchSeparatorDropdown の選択を正しく設定 (「- 」に対応)
        // initializeFieldsではJSON設定の値を直接反映させる
        var savedSeparator = allSettings.save.branchSeparator;
        for (var i = 0; i < branchSeparatorDropdown.items.length; i++) {
            var itemText = branchSeparatorDropdown.items[i].text;
            if ((itemText === "_" && savedSeparator === "_") ||
                (itemText === "- " && savedSeparator === "-") ||
                (itemText === "(なし)" && savedSeparator === "none")) {
                branchSeparatorDropdown.selection = i;
                break;
            }
        }
        branchSeparatorDropdown.parent.layout.layout(true); // 親グループの再描画を強制

        // 初期化時に手動設定フラグをリセット
        isBranchSeparatorManuallySet = false;


        // 連番モードの初期化 (自動モード)
        isCustomSeqNumMode = false; // 初期は自動モード
        seqNumModeCheckbox.value = true; // チェックボックスをON (自動モード)

        // digitsInputの手動編集フラグと_manualSetDigitsValueをリセット
        isDigitsInputManuallyEdited = false;
        _manualSetDigitsValue = 0;

        updateNextFileNamePreview();
        var initFieldsEndTime = new Date().getTime();
        logMessage("initializeFields関数完了: " + (initFieldsEndTime - initFieldsStartTime) + "ms");
    }

    fileListBox.onChange = function() {
        logMessage("ファイルリスト選択変更 (シングルクリック)");
        var selectionChangeStartTime = new Date().getTime();
        
        // シングルクリックで自動モードに戻す
        seqNumModeCheckbox.value = true; // 自動チェックボックスをON
        isCustomSeqNumMode = false; // 自動モードフラグをON
        isDigitsInputManuallyEdited = false; // 手動編集フラグをリセット
        _manualSetDigitsValue = 0; // 手動設定値をリセット

        var info;
        if (!this.selection) {
            // If selection is cleared, revert to active document's info
            info = extractComponents(app.activeDocument.name);
        } else {
            // キャッシュされたコンポーネントを直接使用
            info = this.selection.components; 
        }

        // グループ名履歴を考慮して枝番をグループ名に優先させる処理
        var processedInfo = processComponentsForUI(info, saveHistory.groupNames);

        prefixInput.text = processedInfo.prefix; // 済みの接頭辞を使用
        groupNameInput.text = trimString(processedInfo.group); // 処理済みのグループ名を使用
        branchNumberInput.text = ""; // Always clear branch input on single click as per existing v290 behavior

        // Set _contextualBaseDigits based on selected file or active doc
        if (processedInfo.seqNum && processedInfo.seqNum.match(/^\d+$/)) {
            _contextualBaseDigits = Math.min(processedInfo.seqNum.length, 9); // 9桁に抑制
        } else {
            _contextualBaseDigits = saveHistory.digits; // Fallback to saved digits if no seqNum
        }
        // digitsInput (リストボックス) の選択を更新
        for (var i = 0; i < digitsInput.items.length; i++) {
            if (parseInt(digitsInput.items[i].text, 10) === _contextualBaseDigits) {
                digitsInput.selection = i;
                break;
            }
        }
        digitsInput.parent.layout.layout(true); // 親グループの再描画を強制

        // 枝番区切りドロップダウンの挙動変更
        // シングルクリックでは枝番入力欄はクリアし、枝番区切りはJSONに保存されているデフォルト値に戻す
        branchSeparatorDropdown.onChange = null; // onChangeイベントハンドラを一時的に無効化
        var savedSeparator = allSettings.save.branchSeparator;
        for (var i = 0; i < branchSeparatorDropdown.items.length; i++) {
            var itemText = branchSeparatorDropdown.items[i].text;
            if ((itemText === "_" && savedSeparator === "_") ||
                (itemText === "- " && savedSeparator === "-") ||
                (itemText === "(なし)" && savedSeparator === "none")) {
                branchSeparatorDropdown.selection = i;
                break;
            }
        }
        branchSeparatorDropdown.onChange = originalBranchSeparatorDropdownOnChange; // onChangeイベントハンドラを再度有効化
        branchSeparatorDropdown.parent.layout.layout(true); // 親グループの再描画を強制
        isBranchSeparatorManuallySet = false; // 手動設定フラグをリセット

        updateNextFileNamePreview();
        var selectionChangeEndTime = new Date().getTime();
        logMessage("ファイルリスト選択変更処理完了: " + (selectionChangeEndTime - selectionChangeStartTime) + "ms");
    };

    // ファイル一覧のファイルをダブルクリックするとそのファイルの連番が自動で設定される
    fileListBox.onDoubleClick = function() {
        logMessage("ファイルリストダブルクリック");
        if (this.selection) {
            var selectedItem = this.selection;
            // キャッシュされたコンポーネントから情報を取得
            var info = selectedItem.components; 

            // グループ名履歴を考慮して枝番をグループ名に優先させる処理
            var processedInfo = processComponentsForUI(info, saveHistory.groupNames);

            prefixInput.text = processedInfo.prefix; // 処理済みの接頭辞を使用

            if (processedInfo.seqNum && processedInfo.seqNum.match(/^\d+$/)) {
                // ダブルクリックで連番が001ではなく1のように純粋な数字になるように修正
                seqNumInput.text = String(parseInt(processedInfo.seqNum, 10)); 
                
                // 自動モードのチェックを外し、手動モードに切り替える
                seqNumModeCheckbox.value = false;
                isCustomSeqNumMode = true;

                // digitsInputの手動編集フラグと_manualSetDigitsValueを更新
                isDigitsInputManuallyEdited = true;
                // 純粋な数字の桁数ではなく、元の連番の桁数を記憶する
                _manualSetDigitsValue = Math.min(processedInfo.seqNum.length, 9); 

                // digitsInput (リストボックス) の選択を更新
                for (var i = 0; i < digitsInput.items.length; i++) {
                    if (parseInt(digitsInput.items[i].text, 10) === _manualSetDigitsValue) {
                        digitsInput.selection = i;
                        break;
                    }
                }
                digitsInput.parent.layout.layout(true); // 親グループの再描画を強制
                
                groupNameInput.text = trimString(processedInfo.group); // 処理済みのグループ名を使用
                branchNumberInput.text = trimString(processedInfo.branch); // 処理済みの枝番も反映

                // 枝番の区切り文字を推測し、ドロップダウンに反映
                var originalFileNameWithoutExt = decodeURIComponent(selectedItem.file.name).replace(/\.psd$/i, '');
                var inferredSeparator = inferBranchSeparator(originalFileNameWithoutExt, processedInfo.branch); // processedInfo.branch を使用

                // 枝番が抽出されたが区切り文字がない場合 ('none') は「(なし)」を優先する
                var separatorToApply;
                if (processedInfo.branch === "") { // 枝番が全く抽出されなかった場合 (例: "0001.psd")
                    separatorToApply = allSettings.save.branchSeparator; // ユーザーのデフォルト設定を使用
                } else { // 枝番が抽出された場合 (例: "0001_a.psd", "0001a.psd")
                    separatorToApply = inferredSeparator; // 推測された区切り文字を使用 (1000a.psd の場合は "none")
                }

                // onChangeイベントハンドラを一時的に無効化
                branchSeparatorDropdown.onChange = null; 
                for (var i = 0; i < branchSeparatorDropdown.items.length; i++) {
                    var itemText = branchSeparatorDropdown.items[i].text;
                    if ((separatorToApply === "_" && itemText === "_") ||
                        (separatorToApply === "-" && itemText === "- ") ||
                        (separatorToApply === "none" && itemText === "(なし)")) {
                        branchSeparatorDropdown.selection = i;
                        break;
                    }
                    }
                // onChangeイベントハンドラを再度有効化
                branchSeparatorDropdown.onChange = originalBranchSeparatorDropdownOnChange;
                branchSeparatorDropdown.parent.layout.layout(true); // 親グループの再描画を強制
                isBranchSeparatorManuallySet = false; // 手動設定フラグをリセット

                updateNextFileNamePreview(); // プレビューを更新
                logMessage("ダブルクリックされたファイルの連番と枝番を自動設定: 連番=" + processedInfo.seqNum + ", 枝番=" + processedInfo.branch + ", 区切り文字=" + inferredSeparator);
            } else {
                // 無連番のファイルがダブルクリックされた場合、連番入力欄を空白にする
                seqNumInput.text = "";
                groupNameInput.text = trimString(processedInfo.group); // 処理済みのグループ名を使用
                branchNumberInput.text = trimString(processedInfo.branch); // 処理済みの枝番も反映

                // 自動モードのチェックを外し、手動モードに切り替える
                seqNumModeCheckbox.value = false;
                isCustomSeqNumMode = true;
                isDigitsInputManuallyEdited = false;
                _manualSetDigitsValue = 0;

                // 枝番区切りドロップダウンの挙動変更
                // 枝番がないファイルがダブルクリックされた場合、枝番区切りをJSONに保存されているデフォルト値に戻す
                branchSeparatorDropdown.onChange = null; // onChangeイベントハンドラを一時的に無効化
                var savedSeparator = allSettings.save.branchSeparator;
                for (var i = 0; i < branchSeparatorDropdown.items.length; i++) {
                    var itemText = branchSeparatorDropdown.items[i].text;
                    if ((itemText === "_" && savedSeparator === "_") ||
                        (itemText === "- " && savedSeparator === "-") ||
                        (itemText === "(なし)" && savedSeparator === "none")) {
                        branchSeparatorDropdown.selection = i;
                        break;
                    }
                }
                branchSeparatorDropdown.onChange = originalBranchSeparatorDropdownOnChange; // onChangeイベントハンドラを再度有効化
                branchSeparatorDropdown.parent.layout.layout(true); // 親グループの再描画を強制
                isBranchSeparatorManuallySet = false; // 手動設定フラグをリセット

                updateNextFileNamePreview();
                logMessage("ダブルクリックされたファイルに有効な連番が見つかりませんでした。連番と枝番入力欄をクリアしました。枝番区切りをデフォルトに戻しました。");
            }
        }
    };


    var toggleAdditionalFolderUI = function() {
        additionalFolderSubGroup.enabled = saveToAdditionalCheckbox.value;
    };

    saveToAdditionalCheckbox.onClick = function() {
        logMessage("追加保存チェックボックスクリック: " + (this.value ? "ON" : "OFF"));
        toggleAdditionalFolderUI();
        // チェックボックスの状態変更時に即座にJSONに保存
        allSettings.save.saveToAdditionalFolder = saveToAdditionalCheckbox.value;
        saveSettings(allSettings);
    };

    // --- 8. コントロールボタン ---
    var controlButtonGroup = dialog.add("group");
    if (controlButtonGroup === undefined || controlButtonGroup === null) {
        alert("エラー: コントロールボタンのグループが作成できませんでした。", "UIエラー", true);
        logMessage("エラー: コントロールボタンのグループが作成できませんでした。");
        return; 
    }

    controlButtonGroup.orientation = "row";
    controlButtonGroup.alignChildren = ["center", "center"];
    controlButtonGroup.spacing = 15;
    controlButtonGroup.alignment = ["center", "bottom"];
    
    var okButton = controlButtonGroup.add("button", undefined, "OK");
    if (okButton === undefined || okButton === null) {
        alert("エラー: OKボタンが作成できませんでした。", "UIエラー", true);
        logMessage("エラー: OKボタンが作成できませんでした。");
        return; 
    }
    var cancelButton = controlButtonGroup.add("button", undefined, "キャンセル");
    var clearHistoryButton = controlButtonGroup.add("button", undefined, "履歴を消去");
    // 「上書き保存」ボタンのラベルを「同名保存」に変更
    var overwriteSaveButton = controlButtonGroup.add("button", undefined, "同名保存");

    // Add a flag to prevent multiple clicks from triggering the save process simultaneously
    var isProcessingSave = false;

    okButton.onClick = function() {
        logMessage("「OK」ボタンクリック");
        var btnStartTime = new Date().getTime();
        if (isProcessingSave) {
            logMessage("保存処理が既に進行中のため、クリックを無視しました。");
            return;
        }
        isProcessingSave = true; // Set flag to true at the start of processing

        // performSave用のfinalPaddingDigits決定ロジックを再利用
        var nextInfoForCalc = getNextSequentialInfo(selectedFolder, prefixInput.text, 4, branchNumberInput.text.length > 0); // 仮のdigitsで取得
        var nextSeqNumActualLengthForSave = String(nextInfoForCalc.nextNumber).length;

        var finalPaddingDigits = calculateFinalPaddingDigits(
            isCustomSeqNumMode,
            seqNumInput.text,
            parseInt(digitsInput.selection.text, 10),
            nextSeqNumActualLengthForSave,
            _contextualBaseDigits,
            _manualSetDigitsValue,
            isDigitsInputManuallyEdited
        );
        
        // 最終的な桁数を1-9に抑制 (calculateFinalPaddingDigits内で既に実施されているため、ここでは冗長だが残しても害はない)
        finalPaddingDigits = Math.max(1, Math.min(finalPaddingDigits, 9));


        var addFolder = null;
        if (saveToAdditionalCheckbox.value) {
            addFolder = new Folder(additionalFolderPathText.text);
            if (!addFolder.exists) {
                alert("追加の保存先フォルダが無効です。", "エラー", true);
                logMessage("エラー: 追加の保存先フォルダが無効です: " + additionalFolderPathText.text);
                isProcessingSave = false; // Reset flag on error
                return;
            }
        }

        var saveSuccess = performSave(
            selectedFolder,
            prefixInput.text,
            groupNameInput.text,
            branchNumberInput.text,
            finalPaddingDigits, // ここで決定された最終的なfinalPaddingDigitsを渡す
            branchNumberInput.text.length > 0, // This is `useCurrentDocNumber` param
            addFolder,
            allSettings,
            isCustomSeqNumMode, // isCustomSeqNumModeを渡す
            seqNumInput, // seqNumInputUIを渡す
            digitsInput, // digitsInputUIを渡す
            branchSeparatorDropdown // branchSeparatorDropdownUIを渡す
        );

        if (saveSuccess) {
            saveHistory.prefix = updateHistoryList(prefixInput.text, saveHistory.prefixes)[0]; // 最新のものを保存
            saveHistory.groupName = updateHistoryList(groupNameInput.text, saveHistory.groupNames)[0]; // 最新のものを保存
            saveHistory.digits = finalPaddingDigits; // 保存時の最終桁数を履歴に保存
            saveHistory.saveToAdditionalFolder = saveToAdditionalCheckbox.value;
            // 最終保存フォルダの更新
            saveHistory.lastUsedFolder = selectedFolder.fsName;
            
            saveHistory.prefixes = updateHistoryList(prefixInput.text, saveHistory.prefixes);
            saveHistory.groupNames = updateHistoryList(groupNameInput.text, saveHistory.groupNames);

            saveSettings(allSettings);
            logMessage("ファイル保存成功。ダイアログを閉じます。");
            dialog.close(1);
        } else {
            logMessage("ファイル保存失敗。");
            // If saveSuccess is false, the dialog should NOT close here. The error alert from performSave should have been shown.
        }
        isProcessingSave = false; // Reset flag after processing
        var btnEndTime = new Date().getTime();
        logMessage("「OK」ボタン処理完了: " + (btnEndTime - btnStartTime) + "ms");
    };

    cancelButton.onClick = function() { 
        logMessage("「キャンセル」ボタンクリック。ダイアログを閉じます。");
        dialog.close(0); 
    };

    clearHistoryButton.onClick = function() {
        logMessage("「履歴を消去」ボタンクリック");
        var btnStartTime = new Date().getTime();
        if (confirm("全ての設定履歴を消去しますか？", false, "履歴消去の確認")) {
            if (SETTINGS_FILE.exists) {
                SETTINGS_FILE.remove();
                logMessage("設定ファイル " + SETTINGS_FILE.fsName + " を削除しました。");
            }
            allSettings = loadSettings();
            saveHistory = allSettings.save;
            currentSortSetting = allSettings.sort;
            
            // digitsInput (リストボックス) の選択をデフォルトの"4"に更新
            for (var i = 0; i < digitsInput.items.length; i++) {
                if (parseInt(digitsInput.items[i].text, 10) === 4) {
                    digitsInput.selection = i;
                    break;
                }
            }
            digitsInput.parent.layout.layout(true); // 親グループの再描画を強制

            // branchSeparatorDropdown の選択をデフォルトに設定 (「- 」に対応)
            // onChangeイベントハンドラを一時的に無効化
            branchSeparatorDropdown.onChange = null; 
            branchSeparatorDropdown.selection = 0; // "_" を選択
            // onChangeイベントハンドラを再度有効化
            branchSeparatorDropdown.onChange = originalBranchSeparatorDropdownOnChange;
            branchSeparatorDropdown.parent.layout.layout(true); // 親グループの再描画を強制
            
            // 履歴クリア時に手動設定フラグをリセット
            isBranchSeparatorManuallySet = false;

            saveToAdditionalCheckbox.value = false;
            additionalFolderPathText.text = "";
            toggleAdditionalFolderUI();
            prefixInput.text = ""; // clear fields
            groupNameInput.text = ""; // clear fields
            branchNumberInput.text = ""; // clear fields

            // 防御的なチェックを追加し、updateDropdownListを呼び出す
            if (prefixHistoryList) {
                updateDropdownList(prefixHistoryList, [], prefixInput.text); 
            }
            
            if (groupNameHistoryList) {
                updateDropdownList(groupNameHistoryList, [], groupNameInput.text); 
            }
            
            // 履歴クリア時にlastUsedFolderもクリア
            saveHistory.lastUsedFolder = "";
            selectedFolder = Folder.desktop; // デスクトップをデフォルトに
            folderPathText.text = selectedFolder.fsName; // UIも更新

            updateFileListAndSort(true); // 履歴クリア時はキャッシュを強制更新
            initializeFields(); // 初期フィールド値を再設定
            alert("履歴を消去しました。");
            logMessage("履歴消去完了。");
        } else {
            logMessage("履歴消去がキャンセルされました。");
        }
        var btnEndTime = new Date().getTime();
        logMessage("「履歴を消去」ボタン処理完了: " + (btnEndTime - btnStartTime) + "ms");
    };

    // 「上書き保存」ボタンの機能を「現在スクリプトで選択されているフォルダ」に「現在アクティブなドキュメントの元のファイル名」で保存するように変更
    overwriteSaveButton.onClick = function() {
        logMessage("「同名保存」ボタンクリック");
        var btnStartTime = new Date().getTime();
        if (app.documents.length === 0) {
            alert("開いているドキュメントがありません。", "エラー", true);
            logMessage("同名保存エラー: 開いているドキュメントがありません。");
            return;
        }
        
        var originalDoc = app.activeDocument;
        var originalFileName = decodeURIComponent(originalDoc.name);

        // 現在UIで選択されている保存先フォルダ
        // selectedFolderはグローバル変数として管理されているため、そのまま利用できます。
        var targetFolder = selectedFolder; 

        if (!targetFolder || !targetFolder.exists) {
            alert("保存先フォルダが無効です。フォルダを選択し直してください。", "エラー", true);
            logMessage("同名保存エラー: 保存先フォルダが無効です: " + (targetFolder ? targetFolder.fsName : "未選択"));
            return;
        }

        var savePath = new File(targetFolder.fsName + "/" + originalFileName);

        var psdSaveOptions = new PhotoshopSaveOptions();
        psdSaveOptions.embedColorProfile = true;
        psdSaveOptions.layers = true;
        psdSaveOptions.annotations = true;
        psdSaveOptions.alphaChannels = true;
        psdSaveOptions.spotColors = true;
        psdSaveOptions.iccProfile = true;

        if (savePath.exists) {
            var overwriteConfirm = confirm(
                "警告: 指定されたファイル名で既にファイルが存在します。\n" +
                "ファイル名: \"" + decodeURIComponent(savePath.name) + "\"\n\n" + 
                "上書きしますか？",
                false,
                "ファイル重複警告"
            );
            if (!overwriteConfirm) {
                logMessage("同名保存がユーザーによってキャンセルされました。");
                return;
            }
        }

        try {
            // 現在のドキュメントを、選択されたフォルダに元のファイル名で上書き保存
            originalDoc.saveAs(savePath, psdSaveOptions, true, Extension.LOWERCASE);
            logMessage("ファイル同名保存成功: " + decodeURIComponent(savePath.name));

            // 追加ディレクトリへの保存
            if (saveToAdditionalCheckbox.value) {
                var addFolder = new Folder(additionalFolderPathText.text);
                if (addFolder.exists) {
                    var additionalSavePath = new File(addFolder.fsName + "/" + originalFileName);
                    var tempDoc = originalDoc.duplicate();
                    tempDoc.saveAs(additionalSavePath, psdSaveOptions, true, Extension.LOWERCASE); // コピーとして保存
                    tempDoc.close(SaveOptions.DONOTSAVECHANGES);
                    logMessage("追加保存先へコピー保存成功: " + decodeURIComponent(additionalSavePath.name));
                } else {
                    alert("追加の保存先フォルダが無効です。追加保存はスキップされました。", "警告");
                    logMessage("警告: 追加の保存先フォルダが有効でないため、追加保存はスキップされました。");
                }
            }
            
            // 保存後、元のドキュメントを閉じて、保存したPSDを開き直す
            originalDoc.close(SaveOptions.DONOTSAVECHANGES);
            app.open(savePath);

            dialog.close(1); // 同名保存後、メインダイアログを閉じる
        } catch (e) {
            alert("同名保存中にエラーが発生しました: " + e.message, "エラー", true);
            logMessage("同名保存中にエラー: " + e.message);
        } finally {
            var btnEndTime = new Date().getTime();
            logMessage("「同名保存」ボタン処理完了: " + (btnEndTime - btnStartTime) + "ms");
        }
    };


    // --- 初期化処理 ---
    // digitsInput (リストボックス) の選択を履歴から更新
    var initialDigits = saveHistory.digits;
    var foundInitialDigits = false;
    for (var i = 0; i < digitsInput.items.length; i++) {
        if (parseInt(digitsInput.items[i].text, 10) === initialDigits) {
            digitsInput.selection = i;
            foundInitialDigits = true;
            break;
        }
    }
    if (!foundInitialDigits) {
        digitsInput.selection = 3; // 履歴にない場合はデフォルトの"4"を選択
    }
    digitsInput.parent.layout.layout(true); // 親グループの再描画を強制

    saveToAdditionalCheckbox.value = saveHistory.saveToAdditionalFolder;
    additionalFolderPathText.text = denormalizePathFromJSON(allSettings.save.additionalFolderPath);
    
    // 防御的なチェックを追加
    if (prefixHistoryList) {
        updateDropdownList(prefixHistoryList, saveHistory.prefixes, prefixInput.text);
    }
    if (groupNameHistoryList) {
        updateDropdownList(groupNameHistoryList, saveHistory.groupNames, groupNameInput.text);
    }

    toggleAdditionalFolderUI();

    // --- ファイルリストの読み込みとダイアログ表示の制御 ---
    var loadingInfo = showLoadingPalette(); // 読み込みパレットを表示
    var initialLoadStartTime = new Date().getTime();
    try {
        // updateFileListAndSortにプログレスバーとパレットを渡す
        updateFileListAndSort(true, loadingInfo.progressBar, loadingInfo.dialog); // ファイルリストを強制更新（重い処理）
    } catch (e) {
        logMessage("初期ファイルリスト読み込み中にエラー: " + e.message);
    } finally {
        var initialLoadEndTime = new Date().getTime();
        logMessage("初期ファイルリスト読み込みとUI更新完了: " + (initialLoadEndTime - initialLoadStartTime) + "ms");
        loadingInfo.dialog.close(); // 読み込みパレットを閉じる
    }

    // ファイルリストの読み込みが完了してから初期フィールドを設定
    initializeFields(); // ここに移動

    dialog.show(); // メインダイアログを表示

    var scriptEndTime = new Date().getTime();
    logMessage("--- スクリプト終了 (合計実行時間: " + (scriptEndTime - scriptStartTime) + "ms) ---");
}

main();
