import React from 'react';
import { User } from 'firebase/auth';
import {
  Camera,
  Cloud,
  CloudOff,
  Command,
  FileImage,
  FileOutput,
  FileText,
  Folder,
  Gauge,
  GraduationCap,
  Languages,
  Layers,
  LayoutGrid,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Moon,
  PenTool,
  QrCode,
  RefreshCw,
  ScanText,
  Scissors,
  Sun,
  Trash2,
} from 'lucide-react';
import { ActiveView, AppLanguage, DocCategory } from '../types/scanner';
import { t } from '../utils/i18n';
import type { PdfToolTab } from './PdfToolsView';
import { PWAInstallButton } from './PWAInstallButton';

interface WorkspaceSidebarProps {
  activeView: ActiveView;
  activePdfTool?: PdfToolTab;
  selectedCategory: DocCategory;
  categoryCounts: Record<DocCategory, number>;
  trashCount: number;
  language: AppLanguage;
  theme: 'dark' | 'light';
  currentUser: User | null;
  isSyncing: boolean;
  isSigningIn?: boolean;
  onNavigate: (view: ActiveView) => void;
  onOpenPdfTool?: (tool: PdfToolTab) => void;
  onSelectCategory: (cat: DocCategory) => void;
  onStartScan: () => void;
  onToggleLanguage: () => void;
  onToggleTheme: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onSyncNow: () => void;
  onOpenCommandPalette?: () => void;
}

const FOLDERS: DocCategory[] = ['All', 'Notes', 'Assignments', 'PDFs', 'ID Cards'];

const DIRECT_PDF_TOOLS: Array<{
  id: PdfToolTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'merge', label: 'Merge PDF', icon: Layers },
  { id: 'img2pdf', label: 'Image to PDF', icon: FileImage },
  { id: 'pdf2img', label: 'PDF to Image', icon: FileOutput },
  { id: 'protect', label: 'Protect PDF', icon: Lock },
  { id: 'compress', label: 'Compress PDF', icon: Gauge },
  { id: 'split', label: 'Split PDF', icon: Scissors },
  { id: 'fillsign', label: 'Fill & Sign', icon: PenTool },
  { id: 'organize', label: 'Organize Pages', icon: LayoutGrid },
  { id: 'pdf2text', label: 'PDF to Word/Text', icon: FileText },
];

export const WorkspaceSidebar: React.FC<WorkspaceSidebarProps> = ({
  activeView,
  activePdfTool,
  selectedCategory,
  categoryCounts,
  trashCount,
  language,
  theme,
  currentUser,
  isSyncing,
  isSigningIn = false,
  onNavigate,
  onOpenPdfTool,
  onSelectCategory,
  onStartScan,
  onToggleLanguage,
  onToggleTheme,
  onSignIn,
  onSignOut,
  onSyncNow,
  onOpenCommandPalette,
}) => {
  const scanDeskItems: Array<{
    id: ActiveView;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'documents', label: t(language, 'navDocuments'), icon: FileText },
    { id: 'ocr', label: t(language, 'navOcr'), icon: ScanText },
    { id: 'id-sign', label: t(language, 'navIdSign'), icon: QrCode },
    {
      id: 'trash',
      label: t(language, 'navTrash'),
      icon: Trash2,
      badge: trashCount,
    },
  ];

  return (
    <aside className="hidden lg:flex w-[256px] shrink-0 flex-col bg-[#faf9f5] dark:bg-[#0c1018] border-r border-stone-200/90 dark:border-slate-800/90 h-screen sticky top-0 select-none">
      {/* Brand Lockup */}
      <div className="h-14 px-5 flex items-center justify-between border-b border-stone-200/90 dark:border-slate-800/90">
        <button
          type="button"
          onClick={() => onNavigate('documents')}
          className="flex items-center gap-2.5 text-left cursor-pointer"
        >
          <div className="w-7 h-7 rounded-lg bg-teal-600 text-white flex items-center justify-center font-bold text-sm">
            G
          </div>
          <div>
            <div className="text-sm font-bold text-slate-900 dark:text-white tracking-tight leading-none">
              ScanDesk
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              genesis22.ai.studio
            </div>
          </div>
        </button>
      </div>

      {/* Primary Scan CTA & Command Palette Trigger */}
      <div className="p-4 space-y-2">
        <button
          type="button"
          onClick={onStartScan}
          className="w-full py-2.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-sm"
        >
          <Camera className="w-4 h-4" />
          <span>{t(language, 'scanButton')}</span>
        </button>

        {onOpenCommandPalette && (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="w-full py-2 px-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center justify-between cursor-pointer transition-colors"
          >
            <span className="flex items-center gap-2 truncate">
              <Command className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
              <span className="truncate">{t(language, 'quickCommand')}</span>
            </span>
            <kbd className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
              ⌘K
            </kbd>
          </button>
        )}
      </div>

      {/* Organized Sections: Study with AI, ScanDesk, Direct PDF Tools, Smart Folders */}
      <div className="flex-1 overflow-y-auto px-3 space-y-5">
        {/* Section 1: Study with AI */}
        <div>
          <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Learning Suite
          </div>
          <button
            type="button"
            onClick={() => onNavigate('study')}
            className={`w-full px-3 py-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
              activeView === 'study'
                ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-200'
                : 'border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] text-slate-800 dark:text-slate-200 hover:border-teal-500'
            }`}
          >
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                activeView === 'study'
                  ? 'bg-teal-600 text-white'
                  : 'bg-teal-50 dark:bg-teal-950/70 text-teal-600 dark:text-teal-400'
              }`}
            >
              <GraduationCap className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold truncate">{t(language, 'navStudy')}</div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                1-2 Courses · MCQ · Written · Viva
              </div>
            </div>
          </button>
        </div>

        {/* Section 2: ScanDesk Workspace */}
        <div>
          <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            ScanDesk
          </div>
          <nav className="space-y-0.5">
            {scanDeskItems.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    active
                      ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-teal-600 dark:text-teal-400' : ''
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Section 3: ScanDesk PDF Tools */}
        {onOpenPdfTool && (
          <div>
            <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              ScanDesk PDF Tools
            </div>
            <div className="space-y-0.5">
              {DIRECT_PDF_TOOLS.map((tool) => {
                const Icon = tool.icon;
                const active =
                  (activeView === 'documents' || activeView === 'tools') &&
                  activePdfTool === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => onOpenPdfTool(tool.id)}
                    className={`w-full px-3 py-1.5 rounded-lg text-xs flex items-center gap-2.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 font-semibold'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? 'text-teal-600 dark:text-teal-400' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{tool.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Smart Folders
          </div>
          <div className="space-y-0.5">
            {FOLDERS.map((cat) => {
              const active = activeView === 'documents' && selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    onSelectCategory(cat);
                    onNavigate('documents');
                  }}
                  className={`w-full px-3 py-2 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Folder className="w-3.5 h-3.5 text-slate-400" />
                    <span>{cat}</span>
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                    {categoryCounts[cat] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="px-1">
          <PWAInstallButton />
        </div>
      </div>

      {/* Cloud Vault Account + Preferences Footer */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800/90 space-y-2.5">
        {currentUser ? (
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {currentUser.photoURL ? (
                <img
                  src={currentUser.photoURL}
                  alt={currentUser.displayName || 'User'}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full object-cover shrink-0"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-teal-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                  {(currentUser.displayName || currentUser.email || 'U')[0].toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {currentUser.displayName || currentUser.email?.split('@')[0]}
                </div>
                <div className="text-[10px] text-teal-600 dark:text-teal-400 flex items-center gap-1">
                  <Cloud className="w-3 h-3" />
                  <span>{isSyncing ? 'Syncing...' : t(language, 'cloudSynced')}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={isSyncing}
                onClick={onSyncNow}
                className="flex-1 py-1.5 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-500 text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`}
                />
                <span>Sync</span>
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:text-rose-600 text-[11px] font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1 cursor-pointer"
                title={t(language, 'signOut')}
              >
                <LogOut className="w-3 h-3" />
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={isSigningIn}
            onClick={onSignIn}
            className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#111827] hover:border-teal-500 disabled:opacity-60 disabled:cursor-not-allowed text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-between cursor-pointer"
          >
            <span className="flex items-center gap-2 truncate">
              {isSigningIn ? (
                <Loader2 className="w-3.5 h-3.5 text-teal-500 animate-spin shrink-0" />
              ) : (
                <CloudOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
              <span className="truncate">
                {isSigningIn ? 'Signing in...' : t(language, 'signInGoogle')}
              </span>
            </span>
            {!isSigningIn && (
              <LogIn className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
            )}
          </button>
        )}

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onToggleLanguage}
            className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-teal-500 text-[11px] font-medium text-slate-700 dark:text-slate-300 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Languages className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            <span>{language === 'en' ? 'বাংলা' : 'English'}</span>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="py-1.5 px-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-teal-500 text-[11px] font-medium text-slate-700 dark:text-slate-300 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5 text-amber-400" />
                <span>Light</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5 text-slate-600" />
                <span>Dark</span>
              </>
            )}
          </button>
        </div>
      </div>
    </aside>
  );
};
