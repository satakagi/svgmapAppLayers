import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

// ブラウザと同じく通常のscriptとして実行し、globalThis.KasenSuibouCore を取り出す
vm.runInThisContext(
	fs.readFileSync(new URL("../kasenSuibouCore.js", import.meta.url), "utf8")
);
const {
	KINDS,
	buildDetailUrl,
	classifyStation,
	countByKindAndClass,
	dmsToDegrees,
	escapeHtml,
	extractJsStringArray,
	extractObservedAt,
	parseTopPage,
	sortForDrawing,
} = globalThis.KasenSuibouCore;

const sampleHtml = fs.readFileSync(
	new URL("./fixtures/topPageSample.html", import.meta.url),
	"utf8"
);

test("JS配列を文字列配列として取り出す（evalを使わない）", () => {
	assert.deepEqual(extractJsStringArray("var a =['1','x,y','z\\'q'];", "a"), [
		"1",
		"x,y",
		"z'q",
	]);
	assert.equal(extractJsStringArray("var b =['1'];", "a"), null);
});

test("観測時刻を取り出す", () => {
	assert.equal(extractObservedAt(sampleHtml), "2026/12/22 00:48");
	assert.equal(extractObservedAt("<p>なし</p>"), null);
});

test("度分秒を10進の度に変換する", () => {
	assert.ok(Math.abs(dmsToDegrees("35", "30", "36") - 35.51) < 1e-9);
	assert.ok(Number.isNaN(dmsToDegrees("35", "", "0")));
	assert.ok(Number.isNaN(dmsToDegrees("35", "x", "0")));
});

test("トップページを解析し、カメラを除いた観測所を返す", () => {
	const { observedAt, stations, skipped } = parseTopPage(sampleHtml);
	assert.equal(observedAt, "2026/12/22 00:48");
	assert.equal(skipped, 1); // 座標0の観測所
	assert.deepEqual(
		stations.map((s) => s.kindId),
		["waterLevel", "rain", "rain", "pond", "tide", "waterLevel", "tide"]
	);
	const maruyama = stations.find((s) => s.name === "丸山橋");
	assert.equal(maruyama.status.id, "3");
	assert.ok(Math.abs(maruyama.lat - (35 + 41 / 60 + 32.42 / 3600)) < 1e-6);
	assert.equal(
		maruyama.detailUrl,
		"https://www.kasen-suibo.metro.tokyo.lg.jp/s/other/tsim0403g_219032.html"
	);
	assert.equal(stations.find((s) => s.name === "潮位'テスト").status.id, "none");
});

test("状態を提供元の凡例どおりに分類する", () => {
	const { stations } = parseTopPage(sampleHtml);
	const byName = Object.fromEntries(stations.map((s) => [s.name, s]));
	assert.deepEqual(byName["高浜"].status, {
		id: "10",
		label: "10〜14mm",
		color: "#faf500",
		valueText: "12mm/10分",
	});
	assert.equal(byName["渋谷橋"].status.id, "none");
	assert.equal(byName["試験調節池"].status.label, "80%貯留率");
	assert.equal(byName["試験水門"].status.label, "警戒水位超過");
	assert.equal(byName["欠測橋"].status.label, "休止・欠測等");
	const rain = (v) => classifyStation({ kindId: "rain", raw: { rain: v } });
	assert.equal(rain("0").label, "1mm未満");
	assert.equal(rain("2").label, "1〜2mm");
	assert.equal(rain("30").label, "30mm以上");
	assert.equal(rain("abc").label, "休止・欠測等");
});

test("詳細ページURLは種別ごとのページを指し、不正なコードはトップに戻す", () => {
	assert.equal(
		buildDetailUrl({ kindId: "pond", code: "3B01" }),
		"https://www.kasen-suibo.metro.tokyo.lg.jp/s/other/tsim0406g_3B01.html"
	);
	assert.equal(
		buildDetailUrl({ kindId: "tide", code: "4M02" }),
		"https://www.kasen-suibo.metro.tokyo.lg.jp/s/other/tsim0413g_4M02.html"
	);
	assert.equal(
		buildDetailUrl({ kindId: "rain", tougouCode: "../x" }),
		"https://www.kasen-suibo.metro.tokyo.lg.jp/s/tsim0401g.html"
	);
});

test("配列が欠けている・件数が合わない場合は分かるエラーにする", () => {
	assert.throws(() => parseTopPage("<html></html>"), /観測所データが見つかりません/);
	const broken = sampleHtml.replace("var arrryKansokujoNm =['青砥橋',", "var arrryKansokujoNm =[");
	assert.throws(() => parseTopPage(broken), /件数が一致しません/);
	assert.throws(() => parseTopPage(""), /空です/);
});

test("件数集計と描画順（警戒度の高いものが後）", () => {
	const { stations } = parseTopPage(sampleHtml);
	const counts = countByKindAndClass(stations);
	assert.equal(counts.waterLevel.total, 2);
	assert.equal(counts.rain.classes["10"], 1);
	const ordered = sortForDrawing(stations.filter((s) => s.kindId === "waterLevel"));
	assert.deepEqual(ordered.map((s) => s.name), ["欠測橋", "丸山橋"]);
	for (const kind of KINDS) {
		assert.ok(kind.classes.some((c) => c.id === "none"), kind.id);
	}
});

test("HTMLエスケープ", () => {
	assert.equal(escapeHtml(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
});
