import { isNigerianPhone } from "./phone";

/** Columns of the bulk agent upload, in template order. */
export const AGENT_CSV_COLUMNS = [
  "name",
  "email",
  "phone",
  "state",
  "lga",
  "ward",
  "polling_unit",
] as const;
export type AgentCsvColumn = (typeof AGENT_CSV_COLUMNS)[number];

/** Columns that must be present in the header. */
const HEADER_REQUIRED: AgentCsvColumn[] = ["name", "email", "phone", "state"];
/** Values every row needs; lga/ward/polling_unit may be blank from the right. */
const REQUIRED: AgentCsvColumn[] = ["name", "email", "phone", "state"];

export type AgentCsvRow = Record<AgentCsvColumn, string> & {
  /** 1-based line in the file, header included, so admins can find it. */
  line: number;
  errors: string[];
};

export interface ParsedAgentCsv {
  rows: AgentCsvRow[];
  /** Problems with the file as a whole (e.g. missing columns). */
  fileErrors: string[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Template with one example row, ready to download. */
export function agentCsvTemplate() {
  const example = [
    "Adekunle Omotayo",
    "adekunle@example.com",
    "08031234567",
    "Lagos",
    "Ikeja",
    "Anifowoshe",
    "",
  ];
  return `${AGENT_CSV_COLUMNS.join(",")}\n${example.join(",")}\n`;
}

/** RFC 4180-style parsing: quoted fields, escaped quotes, CRLF or LF. */
function parseCsvText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += c;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const normalize = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, "_");

/** A campaign state as the CSV may refer to it: by name or official code. */
export interface KnownState {
  name: string;
  official_code: string;
}

/** "NG/24", "NG24", "24" and "ng/24" all identify the same unit. */
const codeKey = (v: string) => v.trim().toLowerCase().replace(/^ng/, "").replace(/^[/\s-]+/, "");

/**
 * Parses and checks an agent CSV locally. Only what can be checked without
 * the API is flagged here; LGA/ward/polling-unit values are matched by the
 * server on upload (names, full official codes or codes without "NG").
 */
export function parseAgentCsv(text: string, knownStates: KnownState[]): ParsedAgentCsv {
  const table = parseCsvText(text.replace(/^\uFEFF/, ""));
  const [header, ...body] = table;
  if (!header) return { rows: [], fileErrors: ["The file is empty."] };

  const index = new Map(header.map((h, i) => [normalize(h), i]));
  const missing = HEADER_REQUIRED.filter((c) => !index.has(c));
  if (missing.length) {
    return {
      rows: [],
      fileErrors: [`Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`],
    };
  }

  const states = new Set([
    ...knownStates.map((s) => s.name.trim().toLowerCase()),
    ...knownStates.filter((s) => s.official_code).map((s) => codeKey(s.official_code)),
  ]);
  const seenEmails = new Map<string, number>();
  const rows: AgentCsvRow[] = [];

  body.forEach((cells, i) => {
    if (cells.every((c) => !c.trim())) return; // blank line
    const get = (c: AgentCsvColumn) => {
      const at = index.get(c);
      return at === undefined ? "" : (cells[at] ?? "").trim();
    };
    const row = {
      line: i + 2,
      errors: [] as string[],
      ...(Object.fromEntries(AGENT_CSV_COLUMNS.map((c) => [c, get(c)])) as Record<
        AgentCsvColumn,
        string
      >),
    };

    for (const c of REQUIRED) if (!row[c]) row.errors.push(`${c.replace("_", " ")} is required`);
    if (row.name && !/\s/.test(row.name)) row.errors.push("include first and last name");
    if (row.email && !EMAIL_RE.test(row.email)) row.errors.push("invalid email");
    if (row.phone && !isNigerianPhone(row.phone)) row.errors.push("invalid Nigerian phone");
    if (
      row.state &&
      states.size &&
      !states.has(row.state.toLowerCase()) &&
      !states.has(codeKey(row.state))
    ) {
      row.errors.push(`state "${row.state}" isn't in this campaign`);
    }
    // Levels may be left blank from the right, but none can be skipped.
    if (row.ward && !row.lga) row.errors.push("ward needs an LGA");
    if (row.polling_unit && !row.ward) row.errors.push("polling unit needs a ward");

    const email = row.email.toLowerCase();
    if (email) {
      const first = seenEmails.get(email);
      if (first) row.errors.push(`duplicate email (line ${first})`);
      else seenEmails.set(email, row.line);
    }
    rows.push(row);
  });

  if (!rows.length) return { rows, fileErrors: ["The file has no agent rows."] };
  return { rows, fileErrors: [] };
}
