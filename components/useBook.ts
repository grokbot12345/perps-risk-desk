"use client";

import { useEffect, useState } from "react";
import { freshBook, type PaperBook } from "@/lib/paper";

const KEY = "perps-risk-desk-v1";

function isBook(value: unknown): value is PaperBook {
  if (!value || typeof value !== "object") return false;
  const book = value as PaperBook;
  return book.version === 1 && typeof book.cash === "number" && Array.isArray(book.positions) && !!book.rules;
}

export function useBook() {
  const [book, setBook] = useState<PaperBook | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isBook(parsed)) {
          setBook(parsed);
          return;
        }
      }
    } catch {
      /* ignore a corrupt book and start clean */
    }
    setBook(freshBook());
  }, []);

  useEffect(() => {
    if (!book) return;
    localStorage.setItem(KEY, JSON.stringify(book));
  }, [book]);

  return { book, setBook, ready: book != null };
}
