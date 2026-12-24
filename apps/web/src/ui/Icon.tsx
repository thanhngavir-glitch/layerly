import { ICON_PATHS } from './icon-paths.js';

export type IconName = keyof typeof ICON_PATHS;

export function Icon({ name, className = '' }: { name: IconName; className?: string }) {
  return (
    <svg
      className={`i ${className}`.trim()}
      viewBox="0 0 24 24"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
    />
  );
}

export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2" y="2" width="20" height="20" rx="6" fill="#0B6FC4" />
        <rect x="6" y="6" width="8" height="8" rx="1.5" fill="#FFFFFF" />
        <circle cx="14.5" cy="14.5" r="4.5" fill="#8CCBFA" fillOpacity="0.9" />
      </svg>
    </span>
  );
}
