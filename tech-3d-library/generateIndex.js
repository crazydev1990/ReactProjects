
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const libraryDir = path.join(__dirname, "public", "library");
const booksOutputFile = path.join(__dirname, "src", "booksData.json");
const searchOutputFile = path.join(__dirname, "public", "searchIndex.json");

const CHUNK_SIZE = 900;
const MIN_CHUNK_SIZE = 250;

// 1. Clean extracted PDF text

function cleanText(text) {
  return String(text || "")
    .replace(/\r/g, "\n")
    .replace(/\0/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// 2. Extract PDF text
const PDFTOTEXT_PATH = String.raw`C:\Users\Yash\Downloads\Release-26.09.0-0\poppler-26.09.0\Library\bin\pdftotext.exe`;
function extractPDFText(pdfPath) {
  try {
    const output = execFileSync(
      PDFTOTEXT_PATH,
      ["-enc", "UTF-8", "-layout", pdfPath, "-"],
      {
        encoding: "utf8",
        maxBuffer: 100 * 1024 * 1024,
        windowsHide: true
      }
    );

    return {
      success: true,
      text: cleanText(output),
      error: null
    };
  } catch (error) {
    return {
      success: false,
      text: "",
      error: error.message
    };
  }
}

// 3. Split long text

function splitLongText(text, maxSize = CHUNK_SIZE) {
  const words = text.split(/\s+/);
  const chunks = [];

  let currentChunk = "";

  for (const word of words) {
    const nextChunk = currentChunk
      ? currentChunk + " " + word
      : word;

    if (nextChunk.length > maxSize && currentChunk) {
      chunks.push(currentChunk.trim());
      currentChunk = word;
    } else {
      currentChunk = nextChunk;
    }
  }

  if (currentChunk.trim()) {
    chunks.push(currentChunk.trim());
  }

  return chunks;
}

// 4. Create chunks

function createChunks(text) {
  if (!text) return [];

  const paragraphs = text
    .split(/\n{2,}/)
    .map(item => item.trim())
    .filter(Boolean);

  const chunks = [];
  let currentChunk = "";

  for (const paragraph of paragraphs) {
    if (paragraph.length > CHUNK_SIZE) {
      if (currentChunk.trim()) {
        chunks.push(currentChunk.trim());
        currentChunk = "";
      }

      chunks.push(...splitLongText(paragraph));
      continue;
    }

    const combined = currentChunk
      ? currentChunk + "\n\n" + paragraph
      : paragraph;

    if (combined.length > CHUNK_SIZE && currentChunk) {
      chunks.push(currentChunk.trim());
      currentChunk = paragraph;
    } else {
      currentChunk = combined;
    }
  }

  if (currentChunk.trim()) {
    chunks.push(currentChunk.trim());
  }

  return chunks.filter(
    chunk => chunk.length >= MIN_CHUNK_SIZE || chunks.length === 1
  );
}

// 5. Get folder information

function getFolderInfo(pdfPath) {
  const relativePath = path.relative(libraryDir, pdfPath);
  const pathParts = relativePath.split(path.sep);

  const tech = pathParts.length > 1
    ? pathParts[0]
    : "General";

  const subPath = pathParts.length > 2
    ? pathParts.slice(1, -1).join("/")
    : "";

  return {
    tech,
    subPath,
    relativePath: relativePath.split(path.sep).join("/")
  };
}

// 6. Find all PDFs recursively

function getAllPDFs(folder) {
  if (!fs.existsSync(folder)) {
    return [];
  }

  let pdfFiles = [];

  const entries = fs.readdirSync(folder, {
    withFileTypes: true
  });

  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const fullPath = path.join(folder, entry.name);

    if (entry.isDirectory()) {
      pdfFiles = pdfFiles.concat(getAllPDFs(fullPath));
    } else if (entry.isFile() && /\.pdf$/i.test(entry.name)) {
      pdfFiles.push(fullPath);
    }
  }

  return pdfFiles;
}

// 7. Process PDF

function processPDF(pdfPath, index) {
  const folderInfo = getFolderInfo(pdfPath);

  const fileName = path.basename(pdfPath);
  const title = path.basename(pdfPath, path.extname(pdfPath));
  const id = `book-${index + 1}`;

  const url = "/library/" +
    folderInfo.relativePath
      .split("/")
      .map(encodeURIComponent)
      .join("/");

  const book = {
    id,
    tech: folderInfo.tech,
    subPath: folderInfo.subPath,
    title,
    fileName,
    relativePath: folderInfo.relativePath,
    url
  };

  const extracted = extractPDFText(pdfPath);

  if (!extracted.success) {
    console.error(`Extraction error: ${fileName}`);
    console.error(extracted.error);

    return {
      book,
      chunks: [{
        bookId: id,
        tech: folderInfo.tech,
        subPath: folderInfo.subPath,
        title,
        url,
        part: 0,
        text: "",
        extractionStatus: "error",
        extractionError: extracted.error
      }]
    };
  }

  if (!extracted.text) {
    console.warn(`No text found: ${fileName}`);

    return {
      book,
      chunks: [{
        bookId: id,
        tech: folderInfo.tech,
        subPath: folderInfo.subPath,
        title,
        url,
        part: 0,
        text: "",
        extractionStatus: "no-text"
      }]
    };
  }

  const textChunks = createChunks(extracted.text);

  const chunks = textChunks.map((text, part) => ({
    bookId: id,
    tech: folderInfo.tech,
    subPath: folderInfo.subPath,
    title,
    url,
    part: part + 1,
    text,
    extractionStatus: "success"
  }));

  console.log(
    `Indexed: ${fileName} | ${folderInfo.tech} | ${chunks.length} chunks`
  );

  return {
    book,
    chunks
  };
}

// 8. Generate index

function generateIndex() {
  console.log("\nStarting PDF indexing...\n");

  if (!fs.existsSync(libraryDir)) {
    console.error("Library folder not found:", libraryDir);
    process.exit(1);
  }

  const pdfFiles = getAllPDFs(libraryDir);

  const books = [];
  const searchIndex = [];

  pdfFiles.forEach((pdfPath, index) => {
    const result = processPDF(pdfPath, index);

    books.push(result.book);
    searchIndex.push(...result.chunks);
  });

  fs.mkdirSync(path.dirname(booksOutputFile), {
    recursive: true
  });

  fs.mkdirSync(path.dirname(searchOutputFile), {
    recursive: true
  });

  fs.writeFileSync(
    booksOutputFile,
    JSON.stringify(books, null, 2),
    "utf8"
  );

  fs.writeFileSync(
    searchOutputFile,
    JSON.stringify(searchIndex, null, 2),
    "utf8"
  );

  const successful = searchIndex.filter(
    item => item.extractionStatus === "success"
  ).length;

  const failed = searchIndex.filter(
    item => item.extractionStatus === "error"
  ).length;

  const noText = searchIndex.filter(
    item => item.extractionStatus === "no-text"
  ).length;

  const technologies = [
    ...new Set(books.map(book => book.tech))
  ];

  console.log("\n========== INDEX SUMMARY ==========");
  console.log("Total PDF Files:", pdfFiles.length);
  console.log("Total Books:", books.length);
  console.log("Total Index Records:", searchIndex.length);
  console.log("Successful Chunks:", successful);
  console.log("PDFs With No Extractable Text:", noText);
  console.log("Extraction Errors:", failed);
  console.log("Technologies:", technologies.join(", "));
  console.log("===================================\n");

  console.log("Generated:", booksOutputFile);
  console.log("Generated:", searchOutputFile);
}

generateIndex();
