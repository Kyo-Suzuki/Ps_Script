# Photoshop UXP アクション記録・完全攻略ガイド

UXPプラグインのコマンドをPhotoshopのアクションとして記録し、任意のショートカットキーを割り当てるための「成功確定レシピ」です。

## 1. `manifest.json` の設定
アクション記録を許可するために、必ず `photoshop` ブロックを追加する必要があります。

```json
"manifestVersion": 5,
"photoshop": {
    "enableMenuRecording": true
},
"entrypoints": [
    {
        "type": "command",
        "id": "openDialog",
        "label": { "default": "Sequential Save" }
    }
]
```

## 2. `index.js` の鉄則（3つの黄金律）

アクション再生エンジンは、JavaScriptの特殊なスコープを覗き込むことができません。そのため、以下のルールを厳守する必要があります。

### ① 関数は「トップレベル」で「名前付き」で定義する
アロー関数 (`const foo = () => {}`) を `entrypoints.setup` 内に閉じ込めると、再生エンジンが関数を見つけられません。

```javascript
// ✅ 良い例: トップレベルで名前付き関数を定義
async function openDialog(executionContext, descriptor) {
    // 処理
}
```

### ② `window` オブジェクトに登録する（最重要）
アクション再生時、Photoshopはグローバル空間 (`window`) から、記録された `methodName` と同じ名前の関数を探します。

```javascript
// ✅ 必須手順: 再生エンジンから見えるようにグローバル登録
window.openDialog = openDialog;
```

### ③ `recordAction` API を使う
メニュー項目の挿入に頼らず、JS側から明示的に「今録画して！」と命令するのが最も確実です。

```javascript
async function openDialog(executionContext, descriptor) {
    try {
        await require("photoshop").action.recordAction({
            name: "Sequential Save Dialog", // アクションパネルに表示される名前
            methodName: "openDialog"        // window.openDialog の名前と一致させる
        }, {});
    } catch (e) {
        // 録画中でない場合はエラーになるので無視してOK
    }
    // ...本来の処理...
}
```

## 3. 実行タイミングの罠
`entrypoints.setup` は、`DOMContentLoaded` 等のイベントの中ではなく、**スクリプトのトップレベルで即座に実行**してください。

*   **理由**: Photoshopが起動時にメニューやショートカットを生成しようとした際、`setup` が完了していないとそのコマンドは「無効（グレーアウト）」や「認識不能」とみなされます。

## 4. ショートカット割当の手順
1.  UDTでプラグインを **Reload**。
2.  アクションパネルで **録画開始**。
3.  プラグインをメニューから実行（ダイアログが出て、アクションにステップが追加される）。
4.  録画停止。
5.  作成されたアクションの「アクションオプション」から、**機能キー（F2など）**を割り当てます。

---
この構成に従えば、複雑なロジックを持つプラグインでも確実にショートカット化が可能になります。
