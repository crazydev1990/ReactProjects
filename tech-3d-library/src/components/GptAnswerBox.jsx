
import React, { useEffect, useMemo, useState } from "react";

// ======================================
// CONFIGURATION
// ======================================

const INDEX_URL = "/searchIndex.json";
const MAX_RESULTS = 15;
const MAX_PER_BOOK = 3;

// ======================================
// 1. NORMALIZE TEXT
// ======================================

function normalizeText(value = "") {
  return String(value)
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ======================================
// 2. NORMALIZE WORDS
// ======================================

function normalizeWord(word) {
  if (!word || word.length <= 2) {
    return word;
  }

  if (word.endsWith("ies") && word.length > 4) {
    return word.slice(0, -3) + "y";
  }

  if (
    ["sses", "shes", "ches", "xes", "zes"].some(
      ending => word.endsWith(ending)
    )
  ) {
    return word.slice(0, -2);
  }

  if (word.endsWith("s") && !word.endsWith("ss")) {
    return word.slice(0, -1);
  }

  return word;
}

// ======================================
// 3. GET SEARCH TOKENS
// ======================================

function getTokens(value = "") {
  return normalizeText(value)
    .split(" ")
    .filter(Boolean)
    .map(normalizeWord);
}

// ======================================
// 4. TECHNOLOGY FILTER
// ======================================

function matchesTechnology(itemTech, selectedTech) {
  if (!selectedTech || selectedTech === "All") {
    return true;
  }

  const item = normalizeText(itemTech).replace(/\s/g, "");
  const selected = normalizeText(selectedTech).replace(/\s/g, "");

  if (!item || !selected) {
    return false;
  }

  return (
    item === selected ||
    item.startsWith(selected) ||
    selected.startsWith(item)
  );
}

// ======================================
// 5. SEARCH SCORE
// ======================================

function calculateScore(item, query) {
  const text = normalizeText(item.text || "");
  const title = normalizeText(item.title || "");
  const subPath = normalizeText(item.subPath || "");

  const normalizedQuery = normalizeText(query);
  const queryTokens = getTokens(query);
  const textTokens = getTokens(item.text || "");
  const titleTokens = getTokens(item.title || "");
  const subPathTokens = getTokens(item.subPath || "");

  if (!text || !queryTokens.length) {
    return 0;
  }

  let score = 0;
  let matchedTokens = 0;

  // Exact phrase match
  if (text.includes(normalizedQuery)) {
    score += 20;
  }

  // Individual keyword matching
  for (const token of queryTokens) {
    if (!token) continue;

    const foundInText = textTokens.some(
      word => word === token ||
        word.startsWith(token) ||
        token.startsWith(word)
    );

    const foundInTitle = titleTokens.some(
      word => word === token ||
        word.startsWith(token) ||
        token.startsWith(word)
    );

    const foundInSubPath = subPathTokens.includes(token);

    if (foundInText) {
      score += 5;
      matchedTokens++;
    }

    if (foundInTitle) {
      score += 2;
    }

    if (foundInSubPath) {
      score += 1;
    }
  }

  // All query words matched
  if (matchedTokens === queryTokens.length) {
    score += 10;
  }

  return score;
}

// ======================================
// 6. SEARCH PDF CONTENT
// ======================================

function searchPDFContent(searchIndex, query, selectedTech) {
  if (!query || !query.trim()) {
    return [];
  }

  const results = searchIndex
    .filter(item => {
      if (
        !item ||
        typeof item.text !== "string" ||
        !item.text.trim()
      ) {
        return false;
      }

      // Support old and new index formats
      if (
        item.extractionStatus === "no-text" ||
        item.extractionStatus === "error"
      ) {
        return false;
      }

      return matchesTechnology(item.tech, selectedTech);
    })
    .map(item => ({
      ...item,
      score: calculateScore(item, query)
    }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score);

  // Limit results per PDF
  const finalResults = [];
  const bookCounts = {};

  for (const item of results) {
    const bookId = item.bookId || item.title || "unknown";

    bookCounts[bookId] = bookCounts[bookId] || 0;

    if (bookCounts[bookId] >= MAX_PER_BOOK) {
      continue;
    }

    finalResults.push(item);
    bookCounts[bookId]++;

    if (finalResults.length >= MAX_RESULTS) {
      break;
    }
  }

  return finalResults;
}

// ======================================
// 7. GENERATE ANSWER
// ======================================

function createAnswer(results, query) {
  if (!results.length) {
    return `માફ કરશો, "${query}" માટે પસંદ કરેલી Technology ની PDF ફાઇલોમાં કોઈ matching content મળ્યું નથી.`;
  }

  return (
    `તમારા "${query}" વિષય માટે PDF માંથી મળેલી માહિતી:\n\n` +
    results
      .slice(0, 5)
      .map((item, index) => {
        return `${index + 1}. ${item.text}`;
      })
      .join("\n\n")
  );
}

// ======================================
// 8. MAIN COMPONENT
// ======================================

export default function GptAnswerBox({
  query = "",
  selectedTech = "All",
  onClose
}) {
  const [searchIndex, setSearchIndex] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [copied, setCopied] = useState(false);
  const [displayedAnswer, setDisplayedAnswer] = useState("");

  // ====================================
  // LOAD SEARCH INDEX
  // ====================================

  useEffect(() => {
    let active = true;

    async function loadSearchIndex() {
      try {
        setLoading(true);
        setLoadError("");

        const response = await fetch(INDEX_URL, {
          cache: "no-store"
        });

        if (!response.ok) {
          throw new Error(
            `Search index loading failed: ${response.status}`
          );
        }

        const data = await response.json();

        if (!Array.isArray(data)) {
          throw new Error("Invalid searchIndex.json format.");
        }

        if (active) {
          setSearchIndex(data);
        }
      } catch (error) {
        if (active) {
          setLoadError(error.message);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    loadSearchIndex();

    return () => {
      active = false;
    };
  }, []);

  // ====================================
  // SEARCH RESULTS
  // ====================================

  const results = useMemo(() => {
    return searchPDFContent(
      searchIndex,
      query,
      selectedTech
    );
  }, [searchIndex, query, selectedTech]);

  // ====================================
  // ANSWER
  // ====================================

  const answer = useMemo(() => {
    return createAnswer(results, query);
  }, [results, query]);

  // ====================================
  // TYPING ANIMATION
  // ====================================

  useEffect(() => {
    if (loading || loadError) {
      return;
    }

    setDisplayedAnswer("");

    let position = 0;

    const interval = setInterval(() => {
      position += 4;

      setDisplayedAnswer(answer.slice(0, position));

      if (position >= answer.length) {
        clearInterval(interval);
      }
    }, 10);

    return () => clearInterval(interval);
  }, [answer, loading, loadError]);

  // ====================================
  // COPY ANSWER
  // ====================================

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(answer);

      setCopied(true);

      setTimeout(() => {
        setCopied(false);
      }, 1500);
    } catch (error) {
      console.error("Copy failed:", error);
    }
  }

  // ====================================
  // STYLES
  // ====================================

  const styles = {
    container: {
      background: "#151515",
      color: "#f5f5f5",
      border: "1px solid #b58b35",
      borderRadius: "12px",
      padding: "20px",
      marginTop: "16px",
      width: "100%",
      boxSizing: "border-box",
      boxShadow: "0 4px 18px rgba(0,0,0,0.25)"
    },

    header: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "12px",
      marginBottom: "14px"
    },

    heading: {
      fontSize: "17px",
      fontWeight: "700",
      color: "#e6bd62",
      margin: 0
    },

    button: {
      background: "transparent",
      color: "#e6bd62",
      border: "1px solid #8f702e",
      borderRadius: "6px",
      padding: "6px 11px",
      cursor: "pointer",
      fontSize: "13px"
    },

    answer: {
      whiteSpace: "pre-wrap",
      lineHeight: "1.7",
      fontSize: "14px",
      overflowWrap: "anywhere"
    },

    resultBox: {
      borderTop: "1px solid #444",
      marginTop: "18px",
      paddingTop: "14px"
    },

    resultTitle: {
      color: "#e6bd62",
      fontWeight: "600",
      fontSize: "14px",
      marginBottom: "10px"
    },

    source: {
      display: "block",
      color: "#d8d8d8",
      textDecoration: "none",
      fontSize: "13px",
      padding: "8px 0",
      borderBottom: "1px solid #333"
    },

    muted: {
      color: "#aaa",
      fontSize: "13px"
    },

    error: {
      color: "#ff8585",
      fontSize: "14px"
    }
  };

  // ====================================
  // RENDER
  // ====================================

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <h3 style={styles.heading}>
          PDF AI Search
        </h3>

        <div style={{ display: "flex", gap: "8px" }}>
          <button
            type="button"
            style={styles.button}
            onClick={handleCopy}
            disabled={loading || !!loadError}
          >
            {copied ? "Copied!" : "Copy"}
          </button>

          {onClose && (
            <button
              type="button"
              style={styles.button}
              onClick={onClose}
              aria-label="Close"
            >
              Close
            </button>
          )}
        </div>
      </div>

      <div style={styles.muted}>
        Technology: {selectedTech}
        {" | "}
        Search: {query || "No keyword"}
      </div>

      <div style={{ marginTop: "16px" }}>
        {loading ? (
          <p style={styles.muted}>
            Loading PDF search index...
          </p>
        ) : loadError ? (
          <p style={styles.error}>
            {loadError}
          </p>
        ) : (
          <>
            <div style={styles.answer}>
              {displayedAnswer}
            </div>

            <div style={styles.resultBox}>
              <div style={styles.resultTitle}>
                Matching PDF Sources ({results.length})
              </div>

              {results.length === 0 ? (
                <p style={styles.muted}>
                  No matching PDF content found.
                </p>
              ) : (
                results.map((item, index) => (
                  <a
                    key={`${item.bookId}-${item.part}-${index}`}
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    style={styles.source}
                  >
                    <strong>
                      {item.title || "PDF Document"}
                    </strong>

                    <span>
                      {" | "}
                      {item.tech || "General"}
                      {" | Part "}
                      {item.part || 1}
                    </span>
                  </a>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
