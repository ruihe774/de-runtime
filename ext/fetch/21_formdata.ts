// Copyright 2018-2026 the Deno authors. MIT license.

import { core, primordials } from "ext:core/mod.js";
import { markNotSerializable } from "ext:deno_web/00_not_serializable.js";
import * as webidl from "ext:deno_webidl/00_webidl.js";
import {
  Blob,
  BlobPrototype,
  File,
  FilePrototype,
} from "ext:deno_web/09_file.js";
const {
  ArrayPrototypePush,
  ArrayPrototypeSlice,
  ArrayPrototypeSplice,
  MapPrototypeGet,
  MapPrototypeHas,
  MapPrototypeSet,
  MathRandom,
  ObjectFreeze,
  ObjectFromEntries,
  ObjectPrototypeIsPrototypeOf,
  ReflectApply,
  SafeMap,
  SafeRegExp,
  Symbol,
  SymbolFor,
  StringFromCharCode,
  StringPrototypeCharCodeAt,
  StringPrototypeTrim,
  StringPrototypeSlice,
  StringPrototypeSplit,
  StringPrototypeReplace,
  StringPrototypeIndexOf,
  StringPrototypePadStart,
  StringPrototypeCodePointAt,
  StringPrototypeReplaceAll,
  TypeError,
  TypedArrayPrototypeSubarray,
  Uint8Array,
  TypedArrayPrototypeGetLength,
} = primordials;

// `never` satisfies the `unique symbol` annotation (a destructured `Symbol` is not
// recognized by TypeScript).
const entryList: unique symbol = Symbol("entry list") as never;

type FormDataEntryValue = string | File;

interface FormDataEntry {
  name: string;
  value: FormDataEntryValue;
}

type Inspect = (value: unknown, options?: unknown) => string;

/**
 * @param {string} name
 * @param {string | Blob} value
 * @param {string | undefined} filename
 * @returns {FormDataEntry}
 */
function createEntry(
  name: string,
  value: string | Blob,
  filename: string | undefined,
): FormDataEntry {
  if (
    ObjectPrototypeIsPrototypeOf(BlobPrototype, value) &&
    !ObjectPrototypeIsPrototypeOf(FilePrototype, value)
  ) {
    value = new File([value], "blob", { type: (value as Blob).type });
  }
  if (
    ObjectPrototypeIsPrototypeOf(FilePrototype, value) &&
    filename !== undefined
  ) {
    value = new File([value as File], filename, {
      type: (value as File).type,
      lastModified: (value as File).lastModified,
    });
  }
  return {
    name,
    value: value as FormDataEntryValue,
  };
}

/**
 * @typedef FormDataEntry
 * @property {string} name
 * @property {FormDataEntryValue} value
 */

class FormData {
  declare [webidl.brand]: typeof webidl.brand;

  /** @type {FormDataEntry[]} */
  [entryList]: FormDataEntry[] = [];

  /** @param {void} form */
  constructor(form?: void) {
    if (form !== undefined) {
      webidl.illegalConstructor();
    }
    this[webidl.brand] = webidl.brand;
  }

  /**
   * @param {string} name
   * @param {string | Blob} valueOrBlobValue
   * @param {string} [filename]
   * @returns {void}
   */
  append(
    name: string,
    valueOrBlobValue: string | Blob,
    filename?: string,
  ): void {
    webidl.assertBranded(this, FormDataPrototype);
    const prefix = "Failed to execute 'append' on 'FormData'";
    webidl.requiredArguments(arguments.length, 2, prefix);

    name = webidl.converters["USVString"](name, prefix, "Argument 1");
    if (ObjectPrototypeIsPrototypeOf(BlobPrototype, valueOrBlobValue)) {
      valueOrBlobValue = webidl.converters["Blob"](
        valueOrBlobValue,
        prefix,
        "Argument 2",
      );
      if (filename !== undefined) {
        filename = webidl.converters["USVString"](
          filename,
          prefix,
          "Argument 3",
        );
      }
    } else {
      valueOrBlobValue = webidl.converters["USVString"](
        valueOrBlobValue,
        prefix,
        "Argument 2",
      );
    }

    const entry = createEntry(name, valueOrBlobValue, filename);

    ArrayPrototypePush(this[entryList], entry);
  }

  /**
   * @param {string} name
   * @returns {void}
   */
  delete(name: string): void {
    webidl.assertBranded(this, FormDataPrototype);
    const prefix = "Failed to execute 'delete' on 'FormData'";
    webidl.requiredArguments(arguments.length, 1, prefix);

    name = webidl.converters["USVString"](name, prefix, "Argument 1");

    const list = this[entryList];
    let writeIdx = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i]!.name !== name) {
        list[writeIdx++] = list[i]!;
      }
    }
    if (writeIdx !== list.length) {
      ArrayPrototypeSplice(list, writeIdx);
    }
  }

  /**
   * @param {string} name
   * @returns {FormDataEntryValue | null}
   */
  get(name: string): FormDataEntryValue | null {
    webidl.assertBranded(this, FormDataPrototype);
    const prefix = "Failed to execute 'get' on 'FormData'";
    webidl.requiredArguments(arguments.length, 1, prefix);

    name = webidl.converters["USVString"](name, prefix, "Argument 1");

    const entries = this[entryList];
    for (let i = 0; i < entries.length; ++i) {
      const entry = entries[i]!;
      if (entry.name === name) return entry.value;
    }
    return null;
  }

  /**
   * @param {string} name
   * @returns {FormDataEntryValue[]}
   */
  getAll(name: string): FormDataEntryValue[] {
    webidl.assertBranded(this, FormDataPrototype);
    const prefix = "Failed to execute 'getAll' on 'FormData'";
    webidl.requiredArguments(arguments.length, 1, prefix);

    name = webidl.converters["USVString"](name, prefix, "Argument 1");

    const returnList: FormDataEntryValue[] = [];
    const entries = this[entryList];
    for (let i = 0; i < entries.length; ++i) {
      const entry = entries[i]!;
      if (entry.name === name) ArrayPrototypePush(returnList, entry.value);
    }
    return returnList;
  }

  /**
   * @param {string} name
   * @returns {boolean}
   */
  has(name: string): boolean {
    webidl.assertBranded(this, FormDataPrototype);
    const prefix = "Failed to execute 'has' on 'FormData'";
    webidl.requiredArguments(arguments.length, 1, prefix);

    name = webidl.converters["USVString"](name, prefix, "Argument 1");

    const entries = this[entryList];
    for (let i = 0; i < entries.length; ++i) {
      const entry = entries[i]!;
      if (entry.name === name) return true;
    }
    return false;
  }

  /**
   * @param {string} name
   * @param {string | Blob} valueOrBlobValue
   * @param {string} [filename]
   * @returns {void}
   */
  set(name: string, valueOrBlobValue: string | Blob, filename?: string): void {
    webidl.assertBranded(this, FormDataPrototype);
    const prefix = "Failed to execute 'set' on 'FormData'";
    webidl.requiredArguments(arguments.length, 2, prefix);

    name = webidl.converters["USVString"](name, prefix, "Argument 1");
    if (ObjectPrototypeIsPrototypeOf(BlobPrototype, valueOrBlobValue)) {
      valueOrBlobValue = webidl.converters["Blob"](
        valueOrBlobValue,
        prefix,
        "Argument 2",
      );
      if (filename !== undefined) {
        filename = webidl.converters["USVString"](
          filename,
          prefix,
          "Argument 3",
        );
      }
    } else {
      valueOrBlobValue = webidl.converters["USVString"](
        valueOrBlobValue,
        prefix,
        "Argument 2",
      );
    }

    const entry = createEntry(name, valueOrBlobValue, filename);

    const list = this[entryList];
    let writeIdx = 0;
    let added = false;
    for (let i = 0; i < list.length; i++) {
      if (list[i]!.name === name) {
        if (!added) {
          list[writeIdx++] = entry;
          added = true;
        }
      } else {
        list[writeIdx++] = list[i]!;
      }
    }
    if (!added) {
      ArrayPrototypePush(list, entry);
    } else if (writeIdx !== list.length) {
      ArrayPrototypeSplice(list, writeIdx);
    }
  }

  [SymbolFor("Deno.privateCustomInspect")](
    inspect: Inspect,
    inspectOptions: unknown,
  ) {
    if (ObjectPrototypeIsPrototypeOf(FormDataPrototype, this)) {
      return `${this.constructor.name} ${inspect(
        ObjectFromEntries(this as unknown as Iterable<[string, unknown]>),
        inspectOptions,
      )}`;
    } else {
      return `${this.constructor.name} ${inspect({}, inspectOptions)}`;
    }
  }
}

webidl.mixinPairIterable("FormData", FormData, entryList, "name", "value");

webidl.configureInterface(FormData);
const FormDataPrototype = FormData.prototype;

const ESCAPE_FILENAME_PATTERN = new SafeRegExp(/\r?\n|\r/g);
const ESCAPE_PATTERN = new SafeRegExp(/([\n\r"])/g);
const ESCAPE_MAP = ObjectFreeze({
  "\n": "%0A",
  "\r": "%0D",
  '"': "%22",
});

function escape(str: string, isFilename?: boolean): string {
  return StringPrototypeReplace(
    isFilename
      ? str
      : StringPrototypeReplace(str, ESCAPE_FILENAME_PATTERN, "\r\n"),
    ESCAPE_PATTERN,
    (c: string) => ESCAPE_MAP[c as keyof typeof ESCAPE_MAP],
  );
}

const FORM_DETA_SERIALIZE_PATTERN = new SafeRegExp(/\r(?!\n)|(?<!\r)\n/g);

/**
 * convert FormData to a Blob synchronous without reading all of the files
 * @param {globalThis.FormData} formData
 */
function formDataToBlob(formData: FormData) {
  const boundary = StringPrototypePadStart(
    StringPrototypeSlice(
      StringPrototypeReplaceAll(`${MathRandom()}${MathRandom()}`, ".", ""),
      -28,
    ),
    32,
    "-",
  );
  const chunks: (string | Blob)[] = [];
  const prefix = `--${boundary}\r\nContent-Disposition: form-data; name="`;

  const entries = formData[entryList];
  for (let i = 0; i < entries.length; ++i) {
    const { name, value } = entries[i]!;
    if (typeof value === "string") {
      ArrayPrototypePush(
        chunks,
        prefix +
          escape(name) +
          '"' +
          CRLF +
          CRLF +
          StringPrototypeReplace(value, FORM_DETA_SERIALIZE_PATTERN, CRLF) +
          CRLF,
      );
    } else {
      ArrayPrototypePush(
        chunks,
        prefix +
          escape(name) +
          `"; filename="${escape(value.name, true)}"` +
          CRLF +
          `Content-Type: ${value.type || "application/octet-stream"}\r\n\r\n`,
        value,
        CRLF,
      );
    }
  }

  ArrayPrototypePush(chunks, `--${boundary}--`);

  return new Blob(chunks, {
    type: "multipart/form-data; boundary=" + boundary,
  });
}

const QUOTE_CONTENT_PATTERN = new SafeRegExp(/^"([^"]*)"$/);

/**
 * @param {string} value
 * @returns {Map<string, string>}
 */
function parseContentDisposition(value: string): Map<string, string> {
  /** @type {Map<string, string>} */
  const params = new SafeMap();
  // Forced to do so for some Map constructor param mismatch
  const values = ArrayPrototypeSlice(StringPrototypeSplit(value, ";"), 1);
  for (let i = 0; i < values.length; i++) {
    const entries = StringPrototypeSplit(StringPrototypeTrim(values[i]!), "=");
    if (entries.length > 1) {
      MapPrototypeSet(
        params,
        entries[0]!,
        StringPrototypeReplace(entries[1]!, QUOTE_CONTENT_PATTERN, "$1"),
      );
    }
  }
  return params;
}

/**
 * Decodes a string containing UTF-8 mistakenly decoded as Latin-1 and
 * decodes it correctly.
 * @param {string} latin1String
 * @returns {string}
 */
function decodeLatin1StringAsUtf8(latin1String: string): string {
  const buffer = new Uint8Array(latin1String.length);
  for (let i = 0; i < latin1String.length; i++) {
    buffer[i] = StringPrototypeCharCodeAt(latin1String, i);
  }
  return core.decode(buffer);
}

const CRLF = "\r\n";
const LF = StringPrototypeCodePointAt(CRLF, 1);
const CR = StringPrototypeCodePointAt(CRLF, 0);
const DASH = StringPrototypeCodePointAt("-", 0);
const SPACE = StringPrototypeCodePointAt(" ", 0);
const TAB = StringPrototypeCodePointAt("\t", 0);
const MAX_MULTIPART_PART_HEADER_SIZE = 16 * 1024;
const MAX_MULTIPART_PART_HEADER_COUNT = 128;

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function decodeLatin1Bytes(bytes: Uint8Array): string {
  return ReflectApply(StringFromCharCode, null, bytes);
}

class MultipartParser {
  declare body: Uint8Array;
  declare boundaryChars: Uint8Array;

  /**
   * @param {Uint8Array} body
   * @param {string | undefined} boundary
   */
  constructor(body: Uint8Array, boundary: string | undefined) {
    if (!boundary) {
      throw new TypeError(
        "Cannot construct MultipartParser: multipart/form-data must provide a boundary",
      );
    }

    this.body = body;
    this.boundaryChars = core.encode(`--${boundary}`);
  }

  /**
   * @param {string} headersText
   * @returns {{ headers: Headers, disposition: Map<string, string> }}
   */
  #parseHeaders(headersText: string) {
    const headers = new Headers();
    const rawHeaders = StringPrototypeSplit(headersText, "\r\n");
    let headerCount = 0;
    for (let i = 0; i < rawHeaders.length; ++i) {
      const rawHeader = rawHeaders[i]!;
      const sepIndex = StringPrototypeIndexOf(rawHeader, ":");
      if (sepIndex < 0) {
        continue; // Skip this header
      }
      headerCount++;
      if (headerCount > MAX_MULTIPART_PART_HEADER_COUNT) {
        throw new TypeError("Multipart part has too many headers");
      }
      const key = StringPrototypeSlice(rawHeader, 0, sepIndex);
      const value = StringPrototypeSlice(rawHeader, sepIndex + 1);
      headers.set(key, value);
    }

    const disposition = parseContentDisposition(
      headers.get("Content-Disposition") ?? "",
    );

    return { headers, disposition };
  }

  /**
   * @param {number} index
   * @returns {boolean}
   */
  #matchesBoundary(index: number): boolean {
    for (let i = 0; i < TypedArrayPrototypeGetLength(this.boundaryChars); i++) {
      if (this.body[index + i] !== this.boundaryChars[i]) {
        return false;
      }
    }

    return true;
  }

  /**
   * @param {number} index
   * @returns {{ type: 1 | 2, nextIndex: number } | null}
   */
  #matchDelimiter(index: number): { type: 1 | 2; nextIndex: number } | null {
    if (!this.#matchesBoundary(index)) {
      return null;
    }

    let suffixIndex = index + TypedArrayPrototypeGetLength(this.boundaryChars);
    /** @type {1 | 2} */
    let type: 1 | 2 = 1;
    if (
      this.body[suffixIndex] === DASH &&
      this.body[suffixIndex + 1] === DASH
    ) {
      type = 2;
      suffixIndex += 2;
    }

    // RFC 2046 section 5.1.1 requires receivers to accept transport
    // padding on every boundary delimiter line.
    while (this.body[suffixIndex] === SPACE || this.body[suffixIndex] === TAB) {
      suffixIndex++;
    }

    if (type === 2 && suffixIndex === TypedArrayPrototypeGetLength(this.body)) {
      return { type, nextIndex: suffixIndex };
    }
    if (this.body[suffixIndex] === CR && this.body[suffixIndex + 1] === LF) {
      return { type, nextIndex: suffixIndex + 2 };
    }

    return null;
  }

  /**
   * @returns {{ type: 1 | 2, headerStart: number } | null}
   */
  #findInitialDelimiter() {
    // RFC 2046 section 5.1.1 requires receivers to ignore the preamble.
    // Only consider boundary delimiters at the start of a line so that
    // boundary-looking bytes within the preamble are not accepted.
    for (
      let index = 0;
      index < TypedArrayPrototypeGetLength(this.body);
      index++
    ) {
      const isLineStart =
        index === 0 ||
        (this.body[index - 2] === CR && this.body[index - 1] === LF);
      if (!isLineStart) {
        continue;
      }

      const delimiter = this.#matchDelimiter(index);
      if (delimiter !== null) {
        return { type: delimiter.type, headerStart: delimiter.nextIndex };
      }
    }

    return null;
  }

  /**
   * @returns {FormData}
   */
  parse() {
    const initialDelimiter = this.#findInitialDelimiter();
    if (initialDelimiter === null) {
      throw new TypeError("Unable to parse body as form data");
    }

    const formData = new FormData();
    if (initialDelimiter.type === 2) {
      return formData;
    }

    let headerText = "";
    let headerStart = initialDelimiter.headerStart;
    let state = 1;
    let fileStart = 0;

    for (
      let i = headerStart;
      i < TypedArrayPrototypeGetLength(this.body);
      i++
    ) {
      const byte = this.body[i];
      const prevByte = this.body[i - 1];
      const isNewLine = byte === LF && prevByte === CR;

      if (state === 1) {
        const headerByteLength = i - headerStart + 1;
        if (headerByteLength > MAX_MULTIPART_PART_HEADER_SIZE) {
          throw new TypeError("Multipart part headers are too large");
        }
        if (isNewLine && this.body[i + 1] === CR && this.body[i + 2] === LF) {
          // end of the headers section
          headerText = decodeLatin1Bytes(
            TypedArrayPrototypeSubarray(this.body, headerStart, i + 1),
          );
          state = 2;
          fileStart = i + 3; // After \r\n
        }
      } else if (state === 2) {
        if (isNewLine) {
          const delimiter = this.#matchDelimiter(i + 1);
          if (delimiter === null) {
            continue;
          }

          const { headers, disposition } = this.#parseHeaders(headerText);
          const content = TypedArrayPrototypeSubarray(
            this.body,
            fileStart,
            i - 1,
          );
          // https://fetch.spec.whatwg.org/#ref-for-dom-body-formdata
          // These are UTF-8 decoded as if it was Latin-1.
          // TODO(@andreubotella): Maybe we shouldn't be parsing entry headers
          // as Latin-1.
          const hasFilename = MapPrototypeHas(disposition, "filename");
          const latin1Filename = MapPrototypeGet(disposition, "filename");
          const latin1Name = MapPrototypeGet(disposition, "name");

          headerText = "";

          // Skip nameless parts, but still advance past the matched delimiter.
          if (latin1Name) {
            const name = decodeLatin1StringAsUtf8(latin1Name);
            if (hasFilename) {
              const blob = new Blob([content], {
                type: headers.get("Content-Type") || "application/octet-stream",
              });
              formData.append(
                name,
                blob,
                decodeLatin1StringAsUtf8(latin1Filename),
              );
            } else {
              formData.append(name, core.decode(content));
            }
          }

          if (delimiter.type === 2) {
            break;
          }

          state = 1;
          headerStart = delimiter.nextIndex;
          i = headerStart - 1;
        }
      }
    }

    return formData;
  }
}

/**
 * @param {Uint8Array} body
 * @param {string | undefined} boundary
 * @returns {FormData}
 */
function parseFormData(
  body: Uint8Array,
  boundary: string | undefined,
): FormData {
  const parser = new MultipartParser(body, boundary);
  return parser.parse();
}

/**
 * @param {FormDataEntry[]} entries
 * @returns {FormData}
 */
function formDataFromEntries(entries: FormDataEntry[]): FormData {
  const fd = new FormData();
  fd[entryList] = entries;
  return fd;
}

webidl.converters["FormData"] = webidl.createInterfaceConverter(
  "FormData",
  FormDataPrototype,
);

markNotSerializable(FormDataPrototype);

export {
  FormData,
  formDataFromEntries,
  FormDataPrototype,
  formDataToBlob,
  parseFormData,
};
