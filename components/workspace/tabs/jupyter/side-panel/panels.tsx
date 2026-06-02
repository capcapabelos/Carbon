// components/workspace/tabs/jupyter/side-panel/panels.tsx
//
// Registry of side-panel views. The notebook left-rail iterates this
// list to render its buttons; SidePanel iterates the same list to
// resolve which body component to mount when one is active. The `id`
// is the contract — UI labels and icons can change without rippling.

import type React from "react";

import { renderIconByName } from "../../modelmanager/objecttype/IconColorPicker";
import DatasetsPanel from "./DatasetsPanel";
import LibrariesPanel from "./LibrariesPanel";
import SdkPanel from "./SdkPanel";
import MLPanel from "./MLPanel";

export type RailPanelId = "datasets" | "libraries" | "sdk" | "ml";

export interface RailPanelBodyProps {
  notebookId: string;
}

export interface RailPanel {
  id: RailPanelId;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  Body: React.ComponentType<RailPanelBodyProps>;
}

const DatabaseIcon = ({ size }: { size?: number }) =>
  renderIconByName("database", size);
const BoxIcon = ({ size }: { size?: number }) => renderIconByName("box", size);
// Amber matches WorkspaceShell's model/cube colour (C.model)
const CubeIcon = ({ size }: { size?: number }) =>
  renderIconByName("cube", size, "#E07B39");
// Violet-blue for ML — distinct from the amber model cube
const BrainIcon = ({ size }: { size?: number }) =>
  renderIconByName("brain", size, "#7C6FF7");

export const RAIL_PANELS: readonly RailPanel[] = [
  {
    id: "datasets",
    label: "Datasets",
    icon: DatabaseIcon,
    Body: DatasetsPanel,
  },
  { id: "libraries", label: "Libraries", icon: BoxIcon, Body: LibrariesPanel },
  { id: "sdk", label: "Ontology SDK", icon: CubeIcon, Body: SdkPanel },
  { id: "ml", label: "ML", icon: BrainIcon, Body: MLPanel },
] as const;

export function getRailPanel(id: RailPanelId | null): RailPanel | null {
  if (!id) return null;
  return RAIL_PANELS.find((p) => p.id === id) ?? null;
}
