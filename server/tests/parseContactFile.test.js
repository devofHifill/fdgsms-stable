// Run with: node --test "tests/*.test.js"
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import * as XLSX from "xlsx";
import {
  parseContactFile,
  readContactFileColumns,
} from "../utils/parseContactFile.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fdgsms-import-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

function save(name, content) {
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, content);
  return filePath;
}

function workbook(rows, options) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Leads");
  return XLSX.write(wb, { type: "buffer", ...options });
}

const ROWS = [
  ["First Name", "Last Name", "Email", "Phone", "Website"],
  ["John", "Doe", "john@example.com", 9836597957, "a.com"],
  ["Zoë", "O'Neil", null, "+1 (406) 503-2048", ""],
];

const EXPECTED = [
  { firstName: "John", lastName: "Doe", fullName: "", email: "john@example.com", phone: "9836597957", domainName: "a.com" },
  { firstName: "Zoë", lastName: "O'Neil", fullName: "", email: "", phone: "+1 (406) 503-2048", domainName: "" },
];

for (const [ext, bookType] of [["xlsx", "xlsx"], ["xls", "biff8"]]) {
  test(`reads contacts from .${ext}`, () => {
    const file = save(`contacts.${ext}`, workbook(ROWS, { bookType }));
    assert.deepEqual(parseContactFile(file), EXPECTED);

    const columns = readContactFileColumns(file);
    assert.deepEqual(columns.headers, ROWS[0]);
    assert.equal(columns.totalRows, 2);
    assert.equal(columns.suggestedMapping.phone, "Phone");
  });
}

test("reads names from an old .xls saved in a non-Unicode codepage", () => {
  // The writer only produces codepage 1252, so relabel the file as 1251
  // (Cyrillic) and put the 1251 bytes for "Иван" where the placeholder is.
  const buf = workbook([["Name", "Phone"], ["QQQQ", 9836597957]], { bookType: "biff5" });
  const codepageRecord = buf.indexOf(Buffer.from([0x42, 0x00, 0x02, 0x00, 0xe4, 0x04]));
  const name = buf.indexOf("QQQQ");
  assert.ok(codepageRecord > 0 && name > 0);
  buf.writeUInt16LE(1251, codepageRecord + 4);
  Buffer.from([0xc8, 0xe2, 0xe0, 0xed]).copy(buf, name);

  assert.equal(parseContactFile(save("legacy.xls", buf))[0].firstName, "Иван");
});

test("reads a CSV with a BOM, quotes, blank lines and uneven rows", () => {
  const file = save(
    "contacts.csv",
    "\ufeffFirst Name, Last Name ,Email,Phone\r\n" +
      '"Doe, J","Q ""X""",j@example.com,9836597957\r\n\r\n' +
      "Short,Row\r\n" +
      "Long,Row,l@example.com,4065032048,extra\r\n"
  );
  const rows = parseContactFile(file);
  assert.deepEqual(
    rows.map((r) => [r.firstName, r.lastName, r.email, r.phone]),
    [
      ["Doe, J", 'Q "X"', "j@example.com", "9836597957"],
      ["Short", "Row", "", ""],
      ["Long", "Row", "l@example.com", "4065032048"],
    ]
  );
});

test("a __proto__ column cannot tamper with objects", () => {
  const file = save("proto.csv", "__proto__,Phone\r\npolluted,9836597957\r\n");
  assert.equal(parseContactFile(file)[0].phone, "9836597957");
  assert.equal({}.polluted, undefined);
});

test("a chosen mapping is used, and one that doesn't fit is refused", () => {
  const file = save("mapped.xlsx", workbook([["Who", "Cell A"], ["Ann", 4065032049]], { bookType: "xlsx" }));
  const [row] = parseContactFile(file, { firstName: "Who", phone: "Cell A" });
  assert.equal(row.firstName, "Ann");
  assert.equal(row.phone, "4065032049");
  assert.throws(() => parseContactFile(file, { phone: "Missing" }), { statusCode: 400 });
});
