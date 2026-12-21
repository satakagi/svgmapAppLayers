# 東京都 河川の水位・雨量 LaWA

東京都建設局の「[水防災総合情報システム](https://www.kasen-suibo.metro.tokyo.lg.jp/)」が公開している、都内の水位・雨量・調節池・水門潮位の観測所を地図に表示するLaWAです。各観測所は最新の状態に応じて色分けされ、10分ごとに自動で更新されます。S-LaWA（サンドボックスLaWA）として動かすことを基本にしていますが、従来のLaWAとしても動きます。

## 主な機能

- 水位（179観測所）、雨量（109）、調節池（25）、水門潮位（26）を種別ごとに表示・非表示（観測所数は2026年12月時点）
- 状態による色分けと、区分ごとの件数を示す凡例。警戒度の高い観測所ほど上に重ねて描画
- 観測所をクリックすると、状態・コード・位置・観測時刻と、提供元の詳細ページへのリンクを表示
- 10分ごとの自動更新（オフにもできます）と手動の再読込
- 出典と加工の明記

## データソース（2026年12月21日確認）

- 提供元: 東京都建設局 河川部防災課「東京都 水防災総合情報システム」
- 取得するページ: [トップページ](https://www.kasen-suibo.metro.tokyo.lg.jp/s/tsim0401g.html)（UTF-8、`Cache-Control: max-age=300`、CORSヘッダーなし）

このシステムはAPIを提供していません。代わりにトップページのHTMLに、全観測所の情報がJavaScriptの配列として埋め込まれています。このLaWAはその配列を`eval`を使わずに読み取ります。

| 配列名（提供元の綴り） | 内容 |
| --- | --- |
| `arrayIdoFun` / `arrryIdoFun` / `arrryIdoByo` | 緯度（度・分・秒） |
| `arrryKeidoDo` / `arrryKeidoFun` / `arrryKeidoByo` | 経度（度・分・秒） |
| `arrryKansokujoKbn` | 観測所区分（01 雨量、02 水位、03 調節池、04・05 水門潮位、07・09 カメラ） |
| `arrryKansokujoCd` / `arrryKansokujoNm` | 観測所コード・観測所名 |
| `arrryUryoStatus` | 10分間雨量（mm、負値は欠測） |
| `arrrySuiiLevel` | 水位レベル（0 平常 〜 4） |
| `arrrySuimonChouiLevel` | 水門潮位レベル（0 平常、1 警戒水位未満、2 警戒水位超過） |
| `arrryChoryuritsuStatus` | 調節池貯留率（0 平常、10 貯留開始、50・80・100 %） |
| `arrryShikuchosonCd` / `arrryTougouCd` | 区市町村コード・統合観測所コード（詳細ページのURLに使用） |

色分けの区分は、提供元の地図でアイコンを選ぶ処理（`js/mapMake_smp.js`）と凡例に合わせています。水位レベルは、河川によって基準が「水防団待機・氾濫注意・氾濫危険・氾濫発生」と「50%・80%・氾濫発生」の2系統あります。このため、画面では「レベル1〜4」とだけ示し、基準は詳細ページで確認するよう案内しています。カメラ（区分07・09）は表示しません。

配列が見つからない、または配列ごとの件数が一致しない場合は、提供元ページの構成が変わったものとしてエラーを表示します。東京都の範囲（島しょ部を含む）から外れる座標の観測所は除外します。

## 利用条件と出典

提供元の「[情報提供について](https://www.kasen-suibo.metro.tokyo.lg.jp/s/other/tsim0408g.html)」によると、数値データ、簡単な表・グラフ、河川映像画面は著作権の対象外で、自由に利用できます。利用にあたっての条件は次の3つです。

1. 出典を記載すること
2. 編集・加工した場合は、出典とは別にその旨を明記すること
3. 編集・加工した情報を、東京都が作成したかのように公表・利用しないこと

このLaWAでは、画面の上部とクリック時のダイアログに出典を常に表示しています。あわせて、色分けなどの加工をしていること、東京都が作成した表示ではないことも明記しています。

## CORSプロキシ

提供元はCORSヘッダーを返さないため、データの取得にはCORSプロキシが必要です。取得には`svgMap.getCORSURL()`を使います。

- S-LaWAとして動かす場合: `slawa-config.json`（例: `{"proxyPath": "/proxy?url=", "proxyEncodeUri": true}`）をLaWAと同じディレクトリかオリジンのルートに置いてください。S-LaWAのiframeはopaque origin（`null`）で動くため、`slawa-config.json`とプロキシの応答には`Access-Control-Allow-Origin`ヘッダーが必要です。プロキシでは`www.kasen-suibo.metro.tokyo.lg.jp`を許可してください。
- 従来のLaWAとして動かす場合: 親側（svgmapjs）で設定したプロキシを使います。

### スクリプトを`type="module"`にしない理由

S-LaWAのiframeはopaque originで動くため、`type="module"`のスクリプトはCORSリクエストとして読み込まれます。配信サーバーがCORSヘッダーを返さないと、読み込みに失敗します。そこで`kasenSuibouCore.js`と`kasenSuibou.js`は通常のscriptとして読み込み、解析処理は`globalThis.KasenSuibouCore`として公開しています。

## ファイル構成

| ファイル | 役割 |
| --- | --- |
| `kasenSuibou.svg` | レイヤーのSVG。`data-controller`でHTMLを指定 |
| `kasenSuibou.html` | iframe内のUI（種別の切り替え、凡例、出典） |
| `kasenSuibou.js` | 取得、描画、自動更新、クリック時のダイアログ |
| `kasenSuibouCore.js` | HTMLの解析と状態の分類（DOMに依存しない純粋関数） |
| `test/kasenSuibouCore.test.js` | 解析・分類の単体テスト（`node:test`） |
| `test/fixtures/topPageSample.html` | トップページの構造をまねた試験用データ（値は架空） |

## テスト

```sh
node --test appLayers/prefecturesJA/tokyo/kasenSuibou/test/kasenSuibouCore.test.js
```

ブラウザでは、ローカルのsvgmapjsを使い、`data-lawa-mode="isolated"`でS-LaWAとして起動できることを確認しています。確認した内容は、実データ339観測所の描画、種別の切り替え、クリック時のダイアログ表示です。
