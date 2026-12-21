// License: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
//
// 東京都 水防災総合情報システムのトップページ(HTML)に埋め込まれた
// 観測所データ(JavaScript配列)を解析し、地図表示用に分類する純粋関数群。
// DOMやsvgMapには依存しない(Node.jsのテストからも利用する)。
//
// S-LaWAのiframeはopaque origin(null)で動くため、type="module"のスクリプトは
// 配信サーバーがCORSヘッダーを返さないと読み込めない。そのため通常のscriptとして読み込み、
// globalThis.KasenSuibouCore に公開する。

(function (global) {
"use strict";

const SOURCE_SITE_URL = "https://www.kasen-suibo.metro.tokyo.lg.jp/";
const SOURCE_TOP_URL =
	"https://www.kasen-suibo.metro.tokyo.lg.jp/s/tsim0401g.html";
const SOURCE_DETAIL_BASE_URL =
	"https://www.kasen-suibo.metro.tokyo.lg.jp/s/other/";
const SOURCE_TERMS_URL =
	"https://www.kasen-suibo.metro.tokyo.lg.jp/s/other/tsim0408g.html";

// トップページで使われている配列変数名(提供元の綴りのまま)
const ARRAY_NAMES = Object.freeze({
	latDeg: "arrayIdoFun",
	latMin: "arrryIdoFun",
	latSec: "arrryIdoByo",
	lngDeg: "arrryKeidoDo",
	lngMin: "arrryKeidoFun",
	lngSec: "arrryKeidoByo",
	kbn: "arrryKansokujoKbn",
	code: "arrryKansokujoCd",
	name: "arrryKansokujoNm",
	rain: "arrryUryoStatus",
	waterLevel: "arrrySuiiLevel",
	tideLevel: "arrrySuimonChouiLevel",
	cityCode: "arrryShikuchosonCd",
	tougouCode: "arrryTougouCd",
	pond: "arrryChoryuritsuStatus",
});

const NO_DATA_COLOR = "#9e9e9e";

// 観測所種別。kbnは提供元の観測所区分コード
const KINDS = Object.freeze([
	{
		id: "waterLevel",
		label: "水位",
		kbn: ["02"],
		detailPage: (s) => `tsim0403g_${s.tougouCode}.html`,
		legendTitle: "水位レベル",
		classes: [
			{ id: "4", label: "レベル4", color: "#7b1fa2" },
			{ id: "3", label: "レベル3", color: "#e53935" },
			{ id: "2", label: "レベル2", color: "#fb8c00" },
			{ id: "1", label: "レベル1", color: "#fdd835" },
			{ id: "0", label: "平常", color: "#1e88e5" },
			{ id: "none", label: "休止・欠測等", color: NO_DATA_COLOR },
		],
	},
	{
		id: "rain",
		label: "雨量",
		kbn: ["01"],
		detailPage: (s) => `tsim0403g_${s.tougouCode}.html`,
		legendTitle: "10分間雨量",
		classes: [
			{ id: "30", label: "30mm以上", min: 30, color: "#b40068" },
			{ id: "20", label: "20〜29mm", min: 20, color: "#ff2800" },
			{ id: "15", label: "15〜19mm", min: 15, color: "#ff9900" },
			{ id: "10", label: "10〜14mm", min: 10, color: "#faf500" },
			{ id: "5", label: "5〜9mm", min: 5, color: "#0041ff" },
			{ id: "3", label: "3〜4mm", min: 3, color: "#218cff" },
			{ id: "1", label: "1〜2mm", min: 1, color: "#a0d2ff" },
			{ id: "0", label: "1mm未満", min: 0, color: "#f2f2ff" },
			{ id: "none", label: "休止・欠測等", color: NO_DATA_COLOR },
		],
	},
	{
		id: "pond",
		label: "調節池",
		kbn: ["03"],
		detailPage: (s) => `tsim0406g_${s.code}.html`,
		legendTitle: "調節池貯留率",
		classes: [
			{ id: "100", label: "100%貯留率", color: "#e53935" },
			{ id: "80", label: "80%貯留率", color: "#fb8c00" },
			{ id: "50", label: "50%貯留率", color: "#fdd835" },
			{ id: "10", label: "貯留開始", color: "#4dd0e1" },
			{ id: "0", label: "平常", color: "#1e88e5" },
			{ id: "none", label: "休止・欠測等", color: NO_DATA_COLOR },
		],
	},
	{
		id: "tide",
		label: "水門潮位",
		kbn: ["04", "05"],
		detailPage: (s) => `tsim0413g_${s.code}.html`,
		legendTitle: "水門潮位",
		classes: [
			{ id: "2", label: "警戒水位超過", color: "#e53935" },
			{ id: "1", label: "警戒水位未満", color: "#fdd835" },
			{ id: "0", label: "平常", color: "#1e88e5" },
			{ id: "none", label: "無効", color: NO_DATA_COLOR },
		],
	},
]);

const KIND_BY_ID = Object.freeze(
	Object.fromEntries(KINDS.map((kind) => [kind.id, kind]))
);

const KIND_BY_KBN = Object.freeze(
	Object.fromEntries(
		KINDS.flatMap((kind) => kind.kbn.map((kbn) => [kbn, kind]))
	)
);

// 東京都(島しょ部を含む)を覆う範囲。これを外れる座標は誤りとして除外する
const TOKYO_BOUNDS = Object.freeze({
	minLat: 20,
	maxLat: 36.5,
	minLng: 136,
	maxLng: 154,
});

/**
 * HTML中の `var 名前 = ['a','b',...];` から文字列配列を取り出す。
 * evalは使わず、単引用符で囲まれた要素だけを読み取る。
 * @returns {string[]|null} 見つからなければnull
 */
function extractJsStringArray(html, name) {
	const pattern = new RegExp(
		"var\\s+" + name + "\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*;"
	);
	const match = pattern.exec(html);
	if (!match) return null;
	const values = [];
	const itemPattern = /'((?:[^'\\]|\\.)*)'/g;
	let item;
	while ((item = itemPattern.exec(match[1])) !== null) {
		values.push(item[1].replace(/\\(.)/g, "$1"));
	}
	return values;
}

/** トップページの「YYYY/MM/DD HH:MM 時点」を取り出す */
function extractObservedAt(html) {
	const match = /(\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})\s*時点/.exec(html);
	return match ? match[1].replace(/\s+/, " ") : null;
}

/** 度・分・秒(文字列)を10進の度にする。不正値はNaN */
function dmsToDegrees(deg, min, sec) {
	const values = [deg, min, sec].map((v) =>
		v === undefined || v === null || String(v).trim() === ""
			? NaN
			: Number(v)
	);
	if (values.some((v) => !Number.isFinite(v))) return NaN;
	return values[0] + values[1] / 60 + values[2] / 3600;
}

function isInTokyo(lat, lng) {
	return (
		Number.isFinite(lat) &&
		Number.isFinite(lng) &&
		lat >= TOKYO_BOUNDS.minLat &&
		lat <= TOKYO_BOUNDS.maxLat &&
		lng >= TOKYO_BOUNDS.minLng &&
		lng <= TOKYO_BOUNDS.maxLng
	);
}

/**
 * トップページHTMLを解析し、水位・雨量・調節池・水門潮位の観測所を返す。
 * カメラ等の他種別は対象外。
 * @returns {{observedAt: string|null, stations: object[], skipped: number}}
 */
function parseTopPage(html) {
	if (typeof html !== "string" || html.length === 0) {
		throw new Error("取得したページが空です");
	}
	const arrays = {};
	for (const [key, name] of Object.entries(ARRAY_NAMES)) {
		arrays[key] = extractJsStringArray(html, name);
	}
	const missing = ["latDeg", "latMin", "latSec", "lngDeg", "lngMin", "lngSec", "kbn", "name"].filter(
		(key) => !arrays[key]
	);
	if (missing.length) {
		throw new Error(
			"観測所データが見つかりません。提供元ページの構成が変わった可能性があります（" +
				missing.map((key) => ARRAY_NAMES[key]).join(", ") +
				"）"
		);
	}
	const count = arrays.kbn.length;
	for (const [key, values] of Object.entries(arrays)) {
		if (values && values.length !== count) {
			throw new Error(
				`観測所データの件数が一致しません（${ARRAY_NAMES[key]}: ${values.length}件, 観測所区分: ${count}件）`
			);
		}
	}

	const at = (key, i) => (arrays[key] ? arrays[key][i] : "");
	const stations = [];
	let skipped = 0;
	for (let i = 0; i < count; i++) {
		const kind = KIND_BY_KBN[arrays.kbn[i]];
		if (!kind) continue;
		const lat = dmsToDegrees(at("latDeg", i), at("latMin", i), at("latSec", i));
		const lng = dmsToDegrees(at("lngDeg", i), at("lngMin", i), at("lngSec", i));
		if (!isInTokyo(lat, lng)) {
			skipped++;
			continue;
		}
		const station = {
			index: i,
			kindId: kind.id,
			kbn: arrays.kbn[i],
			code: at("code", i),
			tougouCode: at("tougouCode", i),
			name: at("name", i) || "名称不明",
			cityCode: at("cityCode", i),
			lat: Math.round(lat * 1e6) / 1e6,
			lng: Math.round(lng * 1e6) / 1e6,
			raw: {
				rain: at("rain", i),
				waterLevel: at("waterLevel", i),
				tideLevel: at("tideLevel", i),
				pond: at("pond", i),
			},
		};
		station.status = classifyStation(station);
		station.detailUrl = buildDetailUrl(station);
		stations.push(station);
	}
	return { observedAt: extractObservedAt(html), stations, skipped };
}

function findClass(kind, id) {
	return kind.classes.find((c) => c.id === id) || findClass(kind, "none");
}

function toInteger(value) {
	if (value === undefined || value === null) return NaN;
	const text = String(value).trim();
	if (!/^-?\d+$/.test(text)) return NaN;
	return Number(text);
}

/**
 * 観測所の状態を凡例区分に分類する。提供元の地図アイコンの選び方に合わせている。
 * @returns {{id: string, label: string, color: string, valueText: string}}
 */
function classifyStation(station) {
	const kind = KIND_BY_ID[station.kindId];
	if (!kind) throw new Error("未知の観測所種別: " + station.kindId);
	let cls;
	let valueText = "";
	switch (kind.id) {
		case "rain": {
			const mm = toInteger(station.raw.rain);
			if (!Number.isFinite(mm) || mm < 0) {
				cls = findClass(kind, "none");
			} else {
				cls = kind.classes.find((c) => c.min !== undefined && mm >= c.min);
				valueText = `${mm}mm/10分`;
			}
			break;
		}
		case "waterLevel":
		case "tide": {
			const level = toInteger(
				kind.id === "tide" ? station.raw.tideLevel : station.raw.waterLevel
			);
			cls = findClass(kind, Number.isFinite(level) ? String(level) : "none");
			break;
		}
		case "pond": {
			cls = findClass(kind, String(station.raw.pond).trim());
			break;
		}
	}
	return { id: cls.id, label: cls.label, color: cls.color, valueText };
}

/** 提供元の観測所詳細ページURL */
function buildDetailUrl(station) {
	const kind = KIND_BY_ID[station.kindId];
	const key = kind.id === "rain" || kind.id === "waterLevel"
		? station.tougouCode
		: station.code;
	if (!key || !/^[0-9A-Za-z]+$/.test(key)) return SOURCE_TOP_URL;
	return SOURCE_DETAIL_BASE_URL + kind.detailPage(station);
}

/** 種別ごと・区分ごとの件数 */
function countByKindAndClass(stations) {
	const counts = {};
	for (const kind of KINDS) {
		counts[kind.id] = { total: 0, classes: {} };
		for (const c of kind.classes) counts[kind.id].classes[c.id] = 0;
	}
	for (const s of stations) {
		counts[s.kindId].total++;
		counts[s.kindId].classes[s.status.id]++;
	}
	return counts;
}

/**
 * 描画順。平常より警戒度の高い観測所を後に描いて上に重ねる
 * (classesは警戒度の高い順に並べてある)
 */
function sortForDrawing(stations) {
	const rank = (s) => {
		const kind = KIND_BY_ID[s.kindId];
		const position = kind.classes.findIndex((c) => c.id === s.status.id);
		return s.status.id === "none" ? -1 : kind.classes.length - position;
	};
	return [...stations].sort((a, b) => rank(a) - rank(b));
}

function escapeHtml(value) {
	return String(value ?? "").replace(
		/[&<>"']/g,
		(c) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
	);
}

global.KasenSuibouCore = Object.freeze({
	SOURCE_SITE_URL,
	SOURCE_TOP_URL,
	SOURCE_DETAIL_BASE_URL,
	SOURCE_TERMS_URL,
	KINDS,
	KIND_BY_ID,
	extractJsStringArray,
	extractObservedAt,
	dmsToDegrees,
	parseTopPage,
	classifyStation,
	buildDetailUrl,
	countByKindAndClass,
	sortForDrawing,
	escapeHtml,
});
})(globalThis);
