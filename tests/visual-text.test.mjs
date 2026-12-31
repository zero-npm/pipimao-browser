import test from "node:test";
import assert from "node:assert/strict";
import {
  ocrTree,
  configureTextRecognition,
  visualSettings,
  requireAiIfEnabled,
} from "../src/main/visual-text.ts";
import { locateUiText, evaluateUiText } from "../src/shared/ui-tree.ts";
import { createClickTextStep } from "../src/shared/scripts.ts";
import { sanitizeData } from "../src/main/store.ts";
import { parseTesseractTsv } from '../src/main/linux-ocr.ts';
const frame = {
  meta: { documentId: "d", width: 400, height: 800 },
  width: 200,
  height: 400,
};
const words = [
  { text: "Hello", x: 10, y: 20, width: 40, height: 20 },
  { text: "World", x: 60, y: 20, width: 50, height: 20 },
];

test('Linux OCR groups TSV words into bounded lines and uses the shared coordinate model',()=>{
  const header='level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
  const row=(index,text,x)=>`5\t1\t1\t1\t1\t${index}\t${x}\t20\t20\t20\t99\t${text}`;
  const parsed=parseTesseractTsv([header,row(1,'金币',10),row(2,'余额',35)].join('\n'));
  assert.equal(parsed.text,'金币余额');assert.equal(parsed.lines.length,1);assert.equal(parsed.lines[0].words.length,2);
  const tree=ocrTree(parsed.lines,frame,'Tesseract OCR');assert.equal(tree.version,'Tesseract OCR');assert.equal(tree.nodes[0].rect.x,20);
  assert.throws(()=>parseTesseractTsv(header+'\n'+row(1,'bad',-10)),/坐标/);
});
test("OCR maps screenshot coordinates to viewport, provides phrase and word matching with one recipient per line", () => {
  const tree = ocrTree([{ text: "Hello World", words }], frame);
  assert.equal(tree.source, "ocr");
  assert.equal(tree.nodes[0].rect.width, 200);
  const result = locateUiText(
    tree,
    { ...createClickTextStep("t"), text: "World", match: "exact" },
    () => 0,
  );
  assert.deepEqual(result.node.point, { x: 170, y: 60 });
  assert.equal(result.matches, 1);
  assert.equal(
    evaluateUiText(tree, "if-text", { text: "World" }).condition,
    true,
  );
  assert.equal(evaluateUiText(tree, "get-text", {}).source, "ocr");
});
test("OCR excludes invalid and out-of-frame boxes and rejects oversized text trees", () => {
  assert.equal(
    ocrTree([{ text: "bad", words: [{ ...words[0], x: 1000 }] }], frame).nodes
      .length,
    0,
  );
  assert.equal(
    ocrTree([{ text: "a".repeat(2001), words }], frame).truncated,
    true,
  );
});
test("recognition switches persist, default off, AI placeholder never fabricates recognition", () => {
  const defaults = sanitizeData({}, "D:/Downloads");
  assert.equal(defaults.settings.ocrEnabled, false);
  assert.equal(defaults.settings.aiEnabled, false);
  const enabled = sanitizeData(
    {
      settings: {
        ocrEnabled: true,
        aiEnabled: true,
        aiEndpoint: "https://example.invalid/v1",
        aiModel: "vision",
      },
    },
    "D:/Downloads",
  );
  assert.equal(enabled.settings.aiModel, "vision");
  configureTextRecognition(() => enabled.settings);
  assert.equal(visualSettings().ocrEnabled, true);
  assert.throws(requireAiIfEnabled, /尚未接入/);
  configureTextRecognition(() => defaults.settings);
  assert.doesNotThrow(requireAiIfEnabled);
});
