"use client";

import * as React from "react";
import { useState, useCallback, useRef, useEffect } from "react";
import { Search, X, Loader2, FileText, Highlighter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface SearchResult {
  id: string;
  title: string;
  content: string;
  category: string | null;
  tags: string | null;
  isPinned: boolean;
  isArchived: boolean;
  createdAt: number;
  updatedAt: number;
  snippet: string;
}

interface SearchDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onResultClick: (noteId: string) => void;
}

export function SearchDialog({ isOpen, onClose, onResultClick }: SearchDialogProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const performSearch = useCallback(async (searchQuery: string) => {
    if (searchQuery.length < 2) {
      setResults([]);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(searchQuery)}&limit=10`);
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Search failed");
      }

      setResults(data.results || []);
      setSelectedIndex(-1);
    } catch (e: any) {
      setError(e.message);
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, []);

  // Debounced search
  useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }

    debounceRef.current = setTimeout(() => {
      performSearch(query);
    }, 150);

    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, [query, performSearch]);

  // Focus input when dialog opens
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Handle keyboard navigation
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!isOpen) return;

      switch (e.key) {
        case "Escape":
          onClose();
          break;
        case "ArrowDown":
          e.preventDefault();
          setSelectedIndex((prev) => Math.min(prev + 1, results.length - 1));
          break;
        case "ArrowUp":
          e.preventDefault();
          setSelectedIndex((prev) => Math.max(prev - 1, -1));
          break;
        case "Enter":
          e.preventDefault();
          if (selectedIndex >= 0 && results[selectedIndex]) {
            onResultClick(results[selectedIndex].id);
            onClose();
          }
          break;
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, results, selectedIndex, onClose, onResultClick]);

  if (!isOpen) return null;

  const highlightSnippet = (snippet: string) => {
    // Split by <mark> tags and render highlighted parts
    const parts = snippet.split(/(<mark>|<\/mark>)/);
    return (
      <span className="text-sm text-muted-foreground line-clamp-2">
        {parts.map((part, i) =>
          part === "<mark>" ? (
            <mark key={i} className="bg-yellow-200 dark:bg-yellow-800 text-yellow-900 dark:text-yellow-100 px-0.5 rounded" />
          ) : part === "</mark>" ? (
            null
          ) : (
            <span key={i}>{part}</span>
          )
        )}
      </span>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 px-4">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/30 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Search Dialog */}
      <div className="w-full max-w-2xl bg-background border border-input rounded-xl shadow-xl overflow-hidden animate-in fade-in-0 zoom-in-95 duration-200">
        <div className="relative p-4 border-b border-input">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
            <Input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your notes... (Cmd+K)"
              className="pl-10 pr-10 h-11 text-lg"
              autoComplete="off"
            />
            {query && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="absolute right-2 top-1/2 -translate-y-1/2 h-8 w-8"
                onClick={() => setQuery("")}
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </Button>
            )}
            {loading && (
              <Loader2 className="absolute right-10 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground animate-spin" />
            )}
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <kbd className="px-1.5 py-0.5 bg-muted rounded border">⌘K</kbd>
            <span>to open</span>
            <span className="mx-1">/</span>
            <kbd className="px-1.5 py-0.5 bg-muted rounded border">↑↓</kbd>
            <span>to navigate</span>
            <span className="mx-1">/</span>
            <kbd className="px-1.5 py-0.5 bg-muted rounded border">Enter</kbd>
            <span>to open</span>
            <span className="mx-1">/</span>
            <kbd className="px-1.5 py-0.5 bg-muted rounded border">Esc</kbd>
            <span>to close</span>
          </div>
        </div>

        <div
          ref={resultsRef}
          className="max-h-[60vh] overflow-y-auto p-2"
          role="listbox"
          aria-label="Search results"
        >
          {error && (
            <div className="p-4 text-center text-destructive text-sm">
              {error}
            </div>
          )}

          {loading && results.length === 0 && !error && (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 text-muted-foreground animate-spin" />
              <span className="ml-2 text-muted-foreground">Searching...</span>
            </div>
          )}

          {!loading && results.length === 0 && query.length >= 2 && !error && (
            <div className="p-8 text-center">
              <FileText className="mx-auto h-12 w-12 text-muted-foreground/50 mb-3" />
              <p className="text-muted-foreground">No notes found for "{query}"</p>
              <p className="text-xs text-muted-foreground/70 mt-1">Try different keywords or check spelling</p>
            </div>
          )}

          {!loading && results.length === 0 && query.length < 2 && !error && (
            <div className="p-8 text-center">
              <Highlighter className="mx-auto h-12 w-12 text-muted-foreground/50 mb-3" />
              <p className="text-muted-foreground">Type to search your notes</p>
              <p className="text-xs text-muted-foreground/70 mt-1">Searches titles, content, categories, and tags</p>
            </div>
          )}

          {results.map((result, index) => (
            <button
              key={result.id}
              onClick={() => {
                onResultClick(result.id);
                onClose();
              }}
              onMouseEnter={() => setSelectedIndex(index)}
              className={cn(
                "w-full text-left p-3 rounded-lg transition-colors border",
                index === selectedIndex
                  ? "bg-primary/10 border-primary/50"
                  : "hover:bg-accent border-transparent"
              )}
              role="option"
              aria-selected={index === selectedIndex}
            >
              <div className="flex items-start gap-3">
                <FileText className="h-5 w-5 text-muted-foreground mt-0.5 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <h4 className="font-medium text-foreground truncate">{result.title || "Untitled"}</h4>
                    {result.isPinned && (
                      <span className="text-xs px-1.5 py-0.5 bg-primary/10 text-primary rounded">Pinned</span>
                    )}
                  </div>
                  {result.snippet && (
                    <div className="text-sm text-muted-foreground line-clamp-2 mb-1">
                      {highlightSnippet(result.snippet)}
                    </div>
                  )}
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    {result.category && (
                      <span className="px-2 py-0.5 bg-muted rounded">{result.category}</span>
                    )}
                    {result.tags && (
                      <span className="px-2 py-0.5 bg-muted rounded">{result.tags}</span>
                    )}
                    <span>{new Date(result.updatedAt).toLocaleDateString()}</span>
                  </div>
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}