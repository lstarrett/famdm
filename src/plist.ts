export type PlistValue =
  | { t: "string"; v: string }
  | { t: "bool"; v: boolean }
  | { t: "int"; v: number }
  | { t: "data"; v: Uint8Array }
  | { t: "array"; v: PlistValue[] }
  | { t: "dict"; v: Array<[string, PlistValue]> };

export const str = (v: string): PlistValue => ({ t: "string", v });

export const bool = (v: boolean): PlistValue => ({ t: "bool", v });

export const int = (v: number): PlistValue => {
  if (!Number.isInteger(v)) throw new Error(`plist integer expected, got ${v}`);
  return { t: "int", v };
};

export const data = (v: Uint8Array): PlistValue => ({ t: "data", v });

export const arr = (v: PlistValue[]): PlistValue => ({ t: "array", v });

export const dict = (v: Array<[string, PlistValue]>): PlistValue => ({ t: "dict", v });

/** XML property list, UTF-8, with a trailing newline. */
export function encodePlist(value: PlistValue): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${render(value, 0)}
</plist>
`;
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function wrap(base64: string, columns: number): string[] {
  const lines: string[] = [];
  for (let index = 0; index < base64.length; index += columns) {
    lines.push(base64.slice(index, index + columns));
  }
  return lines;
}

function render(value: PlistValue, indent: number): string {
  const pad = " ".repeat(indent);
  switch (value.t) {
    case "string":
      return `${pad}<string>${escapeXml(value.v)}</string>`;
    case "bool":
      return `${pad}${value.v ? "<true/>" : "<false/>"}`;
    case "int":
      return `${pad}<integer>${value.v}</integer>`;
    case "data":
      return renderData(value.v, pad);
    case "array":
      if (value.v.length === 0) return `${pad}<array/>`;
      return `${pad}<array>\n${value.v.map((item) => render(item, indent + 2)).join("\n")}\n${pad}</array>`;
    case "dict":
      if (value.v.length === 0) return `${pad}<dict/>`;
      return `${pad}<dict>\n${value.v
        .flatMap(([key, item]) => [
          `${pad}  <key>${escapeXml(key)}</key>`,
          render(item, indent + 2),
        ])
        .join("\n")}\n${pad}</dict>`;
  }
}

function renderData(bytes: Uint8Array, pad: string): string {
  const lines = wrap(Buffer.from(bytes).toString("base64"), 68);
  if (lines.length === 1) return `${pad}<data>${lines[0]}</data>`;
  return `${pad}<data>\n${lines.map((line) => `${pad}  ${line}`).join("\n")}\n${pad}</data>`;
}
