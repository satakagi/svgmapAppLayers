// License: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
//
// 東京都 水防災総合情報システムの水位・雨量・調節池・水門潮位を表示するLaWA。
// S-LaWA(サンドボックス)・従来LaWAのどちらでも動作する。
// kasenSuibouCore.js を先に読み込むこと(globalThis.KasenSuibouCore を使う)。

(function () {
"use strict";

const {
	KINDS,
	KIND_BY_ID,
	SOURCE_SITE_URL,
	SOURCE_TERMS_URL,
	SOURCE_TOP_URL,
	countByKindAndClass,
	escapeHtml,
	parseTopPage,
	sortForDrawing,
} = globalThis.KasenSuibouCore;

const PROPERTY_SCHEMA = [
	"種別",
	"観測所名",
	"状態",
	"観測所コード",
	"区市町村コード",
	"観測日時",
];
const AUTO_UPDATE_INTERVAL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 30_000;
const DEFAULT_VISIBLE_KINDS = ["waterLevel", "rain"];
const MARKER_STYLE = Object.freeze({
	waterLevel: { r: 6, stroke: "#ffffff" },
	rain: { r: 5, stroke: "#555555" },
	pond: { r: 7, stroke: "#333333" },
	tide: { r: 7, stroke: "#333333" },
});

let svgMap;
let svgImage;
let initialized = false;
let stations = [];
let observedAt = null;
let autoUpdateTimer = null;
let activeRequest = null;
const visibleKinds = new Set(DEFAULT_VISIBLE_KINDS);
const ui = {};

window.addEventListener("layerWebAppReady", initializeLayer, { once: true });
window.addEventListener("beforeunload", shutdownLayer, { once: true });
// 再利用時などでlayerWebAppReadyより後にモジュールが評価された場合
if (window.svgMap && window.svgImage) {
	initializeLayer();
}

function initializeLayer() {
	if (initialized || !window.svgMap || !window.svgImage) return;
	initialized = true;
	svgMap = window.svgMap;
	svgImage = window.svgImage;

	for (const id of [
		"observedAt",
		"kindFilters",
		"reloadButton",
		"autoUpdateCheck",
		"status",
		"legend",
	]) {
		ui[id] = document.getElementById(id);
	}
	buildKindFilters();
	ui.reloadButton.addEventListener("click", () => void loadStations());
	ui.autoUpdateCheck.addEventListener("change", updateAutoUpdateTimer);

	if (typeof svgMap.setShowPoiProperty === "function") {
		svgMap.setShowPoiProperty(showStationDetail, window.layerID);
	}
	if (window.svgImageProps) {
		window.svgImageProps.isClickable = { value: true, hilightStrokeStyle: {} };
	}

	updateAutoUpdateTimer();
	void loadStations();
}

function shutdownLayer() {
	clearInterval(autoUpdateTimer);
	autoUpdateTimer = null;
	if (activeRequest) activeRequest.abort();
}

function buildKindFilters() {
	ui.kindFilters.replaceChildren();
	for (const kind of KINDS) {
		const label = document.createElement("label");
		const input = document.createElement("input");
		input.type = "checkbox";
		input.value = kind.id;
		input.checked = visibleKinds.has(kind.id);
		input.addEventListener("change", () => {
			if (input.checked) visibleKinds.add(kind.id);
			else visibleKinds.delete(kind.id);
			drawStations();
		});
		const count = document.createElement("span");
		count.className = "count";
		count.id = "count_" + kind.id;
		label.append(input, kind.label, count);
		ui.kindFilters.append(label);
	}
}

function updateAutoUpdateTimer() {
	clearInterval(autoUpdateTimer);
	autoUpdateTimer = null;
	if (ui.autoUpdateCheck.checked) {
		autoUpdateTimer = setInterval(
			() => void loadStations(),
			AUTO_UPDATE_INTERVAL_MS
		);
	}
}

async function loadStations() {
	if (activeRequest) activeRequest.abort();
	const request = new AbortController();
	activeRequest = request;
	const timeout = setTimeout(() => request.abort(), FETCH_TIMEOUT_MS);
	ui.reloadButton.disabled = true;
	setStatus("観測データを取得中…", false);
	try {
		const html = await fetchSourceHtml(request.signal);
		const result = parseTopPage(html);
		if (activeRequest !== request) return;
		stations = result.stations;
		observedAt = result.observedAt;
		ui.observedAt.textContent = observedAt ? observedAt + " 時点" : "不明";
		drawStations();
		setStatus(
			`${stations.length}観測所を表示用に取得しました（取得 ${formatTime(new Date())}）`,
			false
		);
	} catch (error) {
		if (activeRequest !== request) return;
		console.error(error);
		const message =
			error.name === "AbortError"
				? "応答がないため取得を中止しました"
				: error.message || String(error);
		setStatus("取得できませんでした: " + message, true);
	} finally {
		clearTimeout(timeout);
		if (activeRequest === request) {
			activeRequest = null;
			ui.reloadButton.disabled = false;
		}
	}
}

async function fetchSourceHtml(signal) {
	const url = getCorsUrl(SOURCE_TOP_URL);
	let response;
	try {
		response = await fetch(url, { cache: "no-store", signal });
	} catch (error) {
		if (error.name === "AbortError") throw error;
		throw new Error(
			url === SOURCE_TOP_URL
				? "提供元はブラウザからの直接取得（CORS）に対応していません。CORSプロキシを設定してください"
				: "CORSプロキシ経由の通信に失敗しました。プロキシで www.kasen-suibo.metro.tokyo.lg.jp を許可してください"
		);
	}
	if (!response.ok) {
		throw new Error(`HTTP ${response.status} ${response.statusText}`);
	}
	return await response.text();
}

function getCorsUrl(url) {
	if (typeof svgMap?.getCORSURL === "function") {
		try {
			return svgMap.getCORSURL(url);
		} catch (error) {
			console.warn("CORS URLの生成に失敗しました", error);
		}
	}
	return url;
}

function drawStations() {
	const counts = countByKindAndClass(stations);
	for (const kind of KINDS) {
		const span = document.getElementById("count_" + kind.id);
		if (span) span.textContent = `(${counts[kind.id].total})`;
	}
	renderLegend(counts);

	const group = svgImage.getElementById("stations");
	if (!group) return;
	while (group.firstChild) group.removeChild(group.firstChild);
	svgImage.documentElement.setAttribute("property", PROPERTY_SCHEMA.join(","));

	const visible = stations.filter((s) => visibleKinds.has(s.kindId));
	for (const station of sortForDrawing(visible)) {
		group.appendChild(createMarker(station));
	}
	svgMap.refreshScreen();
}

function createMarker(station) {
	const kind = KIND_BY_ID[station.kindId];
	const style = MARKER_STYLE[station.kindId];
	const marker = svgImage.createElement("circle");
	const title = `${station.name}（${kind.label}: ${station.status.label}）`;
	const attributes = {
		cx: 0,
		cy: 0,
		r: style.r,
		fill: station.status.color,
		stroke: style.stroke,
		"stroke-width": 1.5,
		transform: `ref(svg,${station.lng * 100},${-station.lat * 100})`,
		class: "clickable",
		"data-station-index": String(station.index),
		"xlink:title": title,
		content: toCsvLine([
			kind.label,
			station.name,
			station.status.valueText
				? `${station.status.label}（${station.status.valueText}）`
				: station.status.label,
			station.code,
			station.cityCode,
			observedAt || "",
		]),
	};
	for (const [name, value] of Object.entries(attributes)) {
		marker.setAttribute(name, value);
	}
	return marker;
}

function toCsvLine(values) {
	return values
		.map((value) => {
			const text = String(value ?? "");
			return /[,"'\n]/.test(text) ? '"' + text.replace(/["']/g, "") + '"' : text;
		})
		.join(",");
}

function renderLegend(counts) {
	ui.legend.replaceChildren();
	for (const kind of KINDS) {
		if (!visibleKinds.has(kind.id)) continue;
		const block = document.createElement("div");
		block.className = "legend-block";
		const title = document.createElement("div");
		title.className = "legend-title";
		title.textContent = `${kind.label}（${kind.legendTitle}）`;
		block.append(title);
		for (const cls of kind.classes) {
			const item = document.createElement("span");
			item.className = "legend-item";
			const swatch = document.createElement("span");
			swatch.className = "swatch";
			swatch.style.background = cls.color;
			const n = counts[kind.id].classes[cls.id] || 0;
			item.append(swatch, `${cls.label} ${n}`);
			block.append(item);
		}
		ui.legend.append(block);
	}
	if (visibleKinds.has("waterLevel")) {
		const note = document.createElement("div");
		note.className = "count";
		note.textContent =
			"水位レベルは数字が大きいほど危険です。河川ごとの基準水位は提供元の詳細ページで確認してください。";
		ui.legend.append(note);
	}
}

function showStationDetail(target) {
	const index = Number(target?.getAttribute?.("data-station-index"));
	const station = stations.find((s) => s.index === index);
	if (!station) {
		svgMap.showModal(
			buildDialog(
				"観測所情報",
				"<p>観測所の情報が見つかりませんでした。データが更新された可能性があります。</p>"
			),
			360,
			200
		);
		return;
	}
	const kind = KIND_BY_ID[station.kindId];
	const rows = [
		["種別", kind.label],
		["状態", station.status.label],
		["値", station.status.valueText || "-"],
		["観測所コード", station.code || "-"],
		["区市町村コード", station.cityCode || "-"],
		["位置", `${station.lat.toFixed(5)}, ${station.lng.toFixed(5)}`],
		["観測日時", observedAt ? observedAt + " 時点" : "-"],
	];
	const body =
		'<table style="border-collapse:collapse;font-size:13px">' +
		rows
			.map(
				([k, v]) =>
					`<tr><th style="text-align:left;padding:2px 8px 2px 0;white-space:nowrap">${escapeHtml(k)}</th><td style="padding:2px 0">${escapeHtml(v)}</td></tr>`
			)
			.join("") +
		"</table>" +
		`<p style="margin:8px 0"><a href="${escapeHtml(station.detailUrl)}" target="_blank" rel="noopener">提供元の詳細ページ（水位・雨量の推移など）を開く</a></p>` +
		`<p style="margin:8px 0 0;font-size:11px;color:#555">出典: <a href="${SOURCE_SITE_URL}" target="_blank" rel="noopener">東京都 水防災総合情報システム</a>（東京都建設局河川部）。地図表示用に加工しています（<a href="${SOURCE_TERMS_URL}" target="_blank" rel="noopener">情報提供について</a>）。</p>`;
	svgMap.showModal(buildDialog(station.name, body), 400, 340);
}

function buildDialog(title, body) {
	return (
		'<div style="font-family:sans-serif;font-size:13px;line-height:1.5">' +
		`<h3 style="margin:0 0 8px">${escapeHtml(title)}</h3>${body}</div>`
	);
}

function setStatus(message, isError) {
	ui.status.textContent = message;
	ui.status.classList.toggle("error", Boolean(isError));
}

function formatTime(date) {
	return date.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
}
})();
