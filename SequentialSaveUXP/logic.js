// ============================================================================
// ファイル名解析・ソート用ロジック (JSXから移植)
// ============================================================================

const AUTO_BRANCH_SUFFIX_PATTERNS = [/^[a-zA-Z]$/, /^[0-9]{2}$/, /^[0-9]{2}[a-zA-Z]$/, /^[a-zA-Z][0-9]{1,2}$/];
const NO_SEPARATOR_BRANCH_PATTERN = /^[a-zA-Z]$/;
const SHORT_SEQNUM_PATTERN = /^[0-9]{1,2}$/;

// カウンターモック
let _fastPathCount = 0;
let _normalPathCount = 0;
let _lightSortPathCount = 0;

function trimString(str) {
    if (str === null || str === undefined) return "";
    return str.replace(/^\s+|\s+$/g, '');
}

function extractComponents(fileName) {
    let nameWithoutExt = fileName;
    try {
        nameWithoutExt = decodeURIComponent(fileName);
    } catch (e) {
        // デコードに失敗（%記号の不正な並び等）した場合は生の名前をそのまま使用してクラッシュを防ぐ
    }
    nameWithoutExt = nameWithoutExt.replace(/\.psd$/i, '');
    nameWithoutExt = nameWithoutExt.replace(/-復元$/, '');  // #49
    nameWithoutExt = nameWithoutExt.replace(/-recovered$/i, '');  // #49
    let prefix = "";
    let seqNum = "";
    let group = "";
    let branch = "";

    let tempName = nameWithoutExt;
    let lastSeparatorIndex = -1;
    let potentialBranchCandidate = "";

    // 1. 枝番を抽出 (アンダースコア '_')
    lastSeparatorIndex = tempName.lastIndexOf('_');
    if (lastSeparatorIndex !== -1) {
        potentialBranchCandidate = tempName.substring(lastSeparatorIndex + 1);
        for (let i = 0; i < AUTO_BRANCH_SUFFIX_PATTERNS.length; i++) {
            if (potentialBranchCandidate.match(AUTO_BRANCH_SUFFIX_PATTERNS[i])) {
                branch = potentialBranchCandidate;
                tempName = tempName.substring(0, lastSeparatorIndex);
                break;
            }
        }
    }

    // 2. ハイフン '-'
    if (branch === "") {
        lastSeparatorIndex = tempName.lastIndexOf('-');
        if (lastSeparatorIndex !== -1) {
            potentialBranchCandidate = tempName.substring(lastSeparatorIndex + 1);
            for (let i = 0; i < AUTO_BRANCH_SUFFIX_PATTERNS.length; i++) {
                if (potentialBranchCandidate.match(AUTO_BRANCH_SUFFIX_PATTERNS[i])) {
                    branch = potentialBranchCandidate;
                    tempName = tempName.substring(0, lastSeparatorIndex);
                    break;
                }
            }
        }
    }

    // 3. 区切り文字なし
    if (branch === "") {
        let allNumbersInCurrentTempName = tempName.match(/\d+/g);
        if (allNumbersInCurrentTempName && allNumbersInCurrentTempName.length > 0) {
            let lastSeqNumCandidate = allNumbersInCurrentTempName[allNumbersInCurrentTempName.length - 1];
            let lastSeqNumCandidateIndex = tempName.lastIndexOf(lastSeqNumCandidate);

            if (lastSeqNumCandidateIndex !== -1 && (lastSeqNumCandidateIndex + lastSeqNumCandidate.length) < tempName.length) {
                let charAfterSeqNum = tempName.charAt(lastSeqNumCandidateIndex + lastSeqNumCandidate.length);
                if (charAfterSeqNum.match(NO_SEPARATOR_BRANCH_PATTERN) && (lastSeqNumCandidateIndex + lastSeqNumCandidate.length + 1) === tempName.length) {
                    branch = charAfterSeqNum;
                    tempName = tempName.substring(0, lastSeqNumCandidateIndex + lastSeqNumCandidate.length);
                }
            }
        }
    }

    // 探る動作
    if (branch === "") {
        let segments = tempName.match(/(\d+)|(\D+)/g);
        if (segments && segments.length >= 3) {
            let lastSegment = segments[segments.length - 1];
            let secondLastSegment = segments[segments.length - 2];
            let thirdLastSegment = segments[segments.length - 3];

            let isLastSegmentNum = lastSegment.match(/^\d+$/);
            let isSecondLastSegmentAlpha = secondLastSegment.match(NO_SEPARATOR_BRANCH_PATTERN);
            let isThirdLastSegmentNum = thirdLastSegment.match(/^\d+$/);

            if (isLastSegmentNum && lastSegment.match(SHORT_SEQNUM_PATTERN) &&
                isSecondLastSegmentAlpha && isThirdLastSegmentNum) {

                let potentialBranch = secondLastSegment + lastSegment;
                let branchFoundInExploration = false;
                for (let i = 0; i < AUTO_BRANCH_SUFFIX_PATTERNS.length; i++) {
                    if (potentialBranch.match(AUTO_BRANCH_SUFFIX_PATTERNS[i])) {
                        branch = potentialBranch;
                        seqNum = thirdLastSegment;
                        let originalStringBeforeThirdLastNum = tempName.substring(0, tempName.lastIndexOf(thirdLastSegment));
                        tempName = originalStringBeforeThirdLastNum;
                        branchFoundInExploration = true;
                        break;
                    }
                }
            }
        }
    }

    if (seqNum === "") {
        let allNumbersInTempName = tempName.match(/\d+/g);
        if (allNumbersInTempName && allNumbersInTempName.length > 0) {
            seqNum = allNumbersInTempName[allNumbersInTempName.length - 1];
            let seqNumIndex = tempName.lastIndexOf(seqNum);
            prefix = tempName.substring(0, seqNumIndex);
            group = tempName.substring(seqNumIndex + seqNum.length);

            if (group.length > 0 && (group.charAt(0) === '_' || group.charAt(0) === '-')) {
                group = group.substring(1);
            }
        } else {
            prefix = tempName;
            group = "";
            seqNum = "";
        }
    } else {
        prefix = tempName;
        group = "";
    }

    return { prefix: prefix, seqNum: seqNum, group: group, branch: branch };
}

function compareStringsManually(s1, s2) {
    if (!s1) s1 = "";
    if (!s2) s2 = "";

    function stripLeadingSeparator(str) {
        if (str.length > 0 && (str.charAt(0) === '_' || str.charAt(0) === '-')) return str.substring(1);
        return str;
    }

    let s1_stripped = stripLeadingSeparator(s1);
    let s2_stripped = stripLeadingSeparator(s2);
    let lowerS1_stripped = s1_stripped.toLowerCase();
    let lowerS2_stripped = s2_stripped.toLowerCase();

    let len1_stripped = lowerS1_stripped.length;
    let len2_stripped = lowerS2_stripped.length;
    let minLen_stripped = Math.min(len1_stripped, len2_stripped);

    for (let k = 0; k < minLen_stripped; k++) {
        let char1 = lowerS1_stripped.charCodeAt(k);
        let char2 = lowerS2_stripped.charCodeAt(k);
        if (char1 !== char2) return char1 - char2;
    }

    let lengthComparison_stripped = len1_stripped - len2_stripped;
    if (lengthComparison_stripped !== 0) return lengthComparison_stripped;

    let len1_orig = s1.length;
    let len2_orig = s2.length;
    let minLen_orig = Math.min(len1_orig, len2_orig);

    for (let k = 0; k < minLen_orig; k++) {
        let char1_orig = s1.charCodeAt(k);
        let char2_orig = s2.charCodeAt(k);
        if (char1_orig !== char2_orig) return char2_orig - char1_orig;
    }

    return len1_orig - len2_orig;
}

function _fallbackNaturalSortCompare(a, b) {
    let ax = [], bx = [];
    a.replace(/(\d+)|(\D+)/g, function (match, p1, p2) {
        if (p1) ax.push([parseInt(p1, 10), '']);
        else ax.push([NaN, p2]);
    });
    b.replace(/(\d+)|(\D+)/g, function (match, p1, p2) {
        if (p1) bx.push([parseInt(p1, 10), '']);
        else bx.push([NaN, p2]);
    });

    while (ax.length && bx.length) {
        let an = ax.shift();
        let bn = bx.shift();
        let isAnNum = !isNaN(an[0]);
        let isBnNum = !isNaN(bn[0]);

        if (isAnNum && isBnNum) {
            let nn = an[0] - bn[0];
            if (nn !== 0) return nn;
        } else if (isAnNum && !isBnNum) return -1;
        else if (!isAnNum && isBnNum) return 1;

        let sn = compareStringsManually(an[1], bn[1]);
        if (sn !== 0) return sn;
    }
    return ax.length - bx.length;
}

function naturalSortCompare(objA, objB) {
    let compA = objA.components;
    let compB = objB.components;

    let isSimpleFilenameA = (compA.group === "" && compA.branch === "" && compA.seqNum !== "" && !isNaN(parseInt(compA.seqNum, 10)));
    let isSimpleFilenameB = (compB.group === "" && compB.branch === "" && compB.seqNum !== "" && !isNaN(parseInt(compB.seqNum, 10)));

    if (isSimpleFilenameA && isSimpleFilenameB && compA.prefix === compB.prefix) {
        _fastPathCount++;
        return parseInt(compA.seqNum, 10) - parseInt(compB.seqNum, 10);
    }

    _normalPathCount++;

    let prefixComparison = compareStringsManually(compA.prefix, compB.prefix);
    if (prefixComparison !== 0) return prefixComparison;

    let seqA = parseInt(compA.seqNum, 10);
    let seqB = parseInt(compB.seqNum, 10);
    let isSeqANum = !isNaN(seqA) && compA.seqNum !== "";
    let isSeqBNum = !isNaN(seqB) && compB.seqNum !== "";

    if (isSeqANum && isSeqBNum) {
        let seqNumComparison = seqA - seqB;
        if (seqNumComparison !== 0) return seqNumComparison;
    } else if (isSeqANum && !isSeqBNum) return -1;
    else if (!isSeqANum && isSeqBNum) return 1;

    let groupComparison = compareStringsManually(compA.group, compB.group);
    if (groupComparison !== 0) return groupComparison;

    let branchComparison = compareStringsManually(compA.branch, compB.branch);
    if (branchComparison !== 0) return branchComparison;

    return _fallbackNaturalSortCompare(objA.name, objB.name);
}

function naturalSortCompareLight(objA, objB) {
    _lightSortPathCount++;
    let compA = objA.components;
    let compB = objB.components;
    let seqA = parseInt(compA.seqNum, 10);
    let seqB = parseInt(compB.seqNum, 10);
    let isSeqANum = !isNaN(seqA) && compA.seqNum !== "";
    let isSeqBNum = !isNaN(seqB) && compB.seqNum !== "";

    if (isSeqANum && isSeqBNum) {
        let result = seqA - seqB;
        if (result !== 0) return result;
    } else if (isSeqANum && !isSeqBNum) return -1;
    else if (!isSeqANum && isSeqBNum) return 1;
    return 0;
}

function _groupAndSortByPrefix(processedFiles) {
    let groupedFiles = {};
    for (let i = 0; i < processedFiles.length; i++) {
        let fileInfo = processedFiles[i];
        let prefix = fileInfo.components.prefix;
        if (!groupedFiles[prefix]) groupedFiles[prefix] = [];
        groupedFiles[prefix].push(fileInfo);
    }
    let sortedKeys = Object.keys(groupedFiles);
    sortedKeys.sort(compareStringsManually);

    let combinedSortedFiles = [];
    for (let k = 0; k < sortedKeys.length; k++) {
        let group = groupedFiles[sortedKeys[k]];
        group.sort(naturalSortCompareLight);
        combinedSortedFiles = combinedSortedFiles.concat(group);
    }
    return combinedSortedFiles;
}

function _sortIdenticalSequenceBlocks(preSortedFiles) {
    let finalSortedFiles = [];
    let currentBlock = [];

    for (let i = 0; i < preSortedFiles.length; i++) {
        let currentFile = preSortedFiles[i];
        let prevFile = (i > 0) ? preSortedFiles[i - 1] : null;

        if (prevFile === null || currentFile.components.prefix !== prevFile.components.prefix || currentFile.components.seqNum !== prevFile.components.seqNum) {
            if (currentBlock.length > 0) {
                currentBlock.sort(naturalSortCompare);
                finalSortedFiles = finalSortedFiles.concat(currentBlock);
            }
            currentBlock = [currentFile];
        } else {
            currentBlock.push(currentFile);
        }
    }
    if (currentBlock.length > 0) {
        currentBlock.sort(naturalSortCompare);
        finalSortedFiles = finalSortedFiles.concat(currentBlock);
    }
    return finalSortedFiles;
}

function performThreeStageSort(processedFiles) {
    let preSortedFiles = _groupAndSortByPrefix(processedFiles);
    return _sortIdenticalSequenceBlocks(preSortedFiles);
}

// 次の連番情報を算出するロジック
function getNextSequentialInfo(files, currentPrefix, digits) {
    let maxNumber = 0;
    for (let i = 0; i < files.length; i++) {
        let components = files[i].components;
        if (components.prefix === currentPrefix && components.seqNum !== "") {
            let currentFileNumber = parseInt(components.seqNum, 10);
            if (!isNaN(currentFileNumber) && currentFileNumber > maxNumber) {
                maxNumber = currentFileNumber;
            }
        }
    }

    let newNumber = maxNumber + 1;
    let safeDigits = (isNaN(digits) || digits < 1) ? 1 : digits;
    let actualNumLength = String(newNumber).length;
    let finalDigits = Math.max(safeDigits, actualNumLength);
    let paddedNumber = (Array(finalDigits + 1).join("0") + String(newNumber)).slice(-finalDigits);

    return {
        nextNumber: newNumber,
        paddedNumber: paddedNumber
    };
}

// CommonJS形式でエクスポート
module.exports = {
    extractComponents,
    performThreeStageSort,
    getNextSequentialInfo
};
