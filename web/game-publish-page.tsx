import { GameStudioPage } from "./game-studio-page.js";
import type { StudioNavigateOptions, StudioSection } from "./studio-shared.js";

export function GamePublishPage(props: {
  projectId?: string;
  onSelectProject: (id: string | undefined) => void;
  onNavigate: (view: StudioSection, projectId?: string, opts?: StudioNavigateOptions) => void;
  onOpenController?: () => void;
}) {
  return <GameStudioPage {...props} initialTab="publish" />;
}
