import type { ComponentType } from 'react';

/** A setting a plugin declares in its manifest. */
export interface SettingDef {
  key: string;
  type?: 'text' | 'boolean' | 'select';
  label?: string;
  options?: string[];
  default?: unknown;
}

/** A colour theme brought by a plugin. */
export interface ThemeDef {
  id: string;
  name?: string;
  icon?: string;
  colors: Record<string, string>;
}

/** What `hooks['toolbar-button']` / `hooks['entity-tab']` may carry. */
export interface HookConfig {
  label?: string;
  icon?: string;
  badge?: string;
  [key: string]: unknown;
}

export interface PluginManifest {
  id: string;
  name?: string;
  version?: string;
  sdkVersion?: string;
  description?: string;
  author?: string;
  icon?: string;
  category?: string;
  docs?: string;
  docsI18n?: Record<string, string>;
  hooks?: Record<string, HookConfig | boolean>;
  permissions?: string[];
  settings?: SettingDef[];
  themes?: ThemeDef[];
  defaultEnabled?: boolean;
  /** SHA-256 of the installed bundle, for plugins installed at runtime. */
  bundleHash?: string;
  source?: string;
}

/** The component a plugin contributes. It receives the normalised context. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PluginPanel = ComponentType<any>;

export interface PluginComponents {
  Panel?: PluginPanel;
  Sidebar?: PluginPanel;
  Toolbar?: PluginPanel;
  ContextMenu?: PluginPanel;
}

/** One finding of `validateManifest`. */
export interface ManifestProblem {
  level: 'error' | 'warn';
  message: string;
}

export type PluginSettings = Record<string, unknown>;

/** What `engine.getAll()` lists. */
export interface PluginInfo extends PluginManifest {
  id: string;
  enabled: boolean;
  hasPanel: boolean;
  hasToolbar: boolean;
  hasSidebar: boolean;
  hasContextMenu: boolean;
  docs?: string;
  problems: ManifestProblem[];
  source: string;
}
