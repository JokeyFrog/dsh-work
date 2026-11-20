export interface GameSourceInput {
  category: "case" | "asset" | "news";
  title: string;
  body: string;
  sourceUrl?: string;
  assetRef?: string;
}
export interface GameSource extends GameSourceInput {
  id: string;
  createdAt: number;
}
export interface GameSuggestion {
  id: string;
  title: string;
  detail: string;
  sourceIds: string[];
  todoId?: string;
}
export interface GameAnalysis {
  id: string;
  createdAt: number;
  provider: string;
  model: string;
  sourceIds: string[];
  suggestions: GameSuggestion[];
}
export interface GameLibrarySnapshot {
  projectId: string;
  sources: GameSource[];
  analyses: GameAnalysis[];
}
export interface GameLibraryProjects {
  projects: { id: string; name: string }[];
  model: { available: boolean; provider?: string; model?: string; reason?: string };
}
// A Todo keeps its own small evidence receipt even if the human removes the original library.
export interface GameLibraryOrigin {
  projectId: string;
  analysisId: string;
  suggestionId: string;
  sources: (Omit<GameSource, "body"> & { excerpt: string })[];
}
