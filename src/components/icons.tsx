import type { ReactNode, SVGProps } from "react";

/**
 * Ionity icon set — custom geometric marks for the primary Fusion UI (navigation, title bar,
 * edge tab). They share a single 24px grid, 1.8 stroke and an "ion" accent dot so the shell has
 * its own identity instead of generic icon-library glyphs.
 */
export type IonIconProps = SVGProps<SVGSVGElement> & { size?: number };

function IonGlyph({ size = 17, children, ...rest }: IonIconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

/** Ion dot accent shared across the set. */
function IonDot({ cx, cy, r = 1.55 }: { cx: number; cy: number; r?: number }) {
  return <circle cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />;
}

export function IonHome(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M3.5 11.2 12 4l8.5 7.2" />
      <path d="M6.2 10.4v8.1c0 .8.6 1.5 1.5 1.5h8.6c.9 0 1.5-.7 1.5-1.5v-8.1" />
      <path d="M10.4 20v-5.2h3.2V20" />
      <IonDot cx={12} cy={9.2} r={1.2} />
    </IonGlyph>
  );
}

export function IonChat(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M4 6.8C4 5.3 5.2 4 6.8 4h10.4C18.8 4 20 5.3 20 6.8v7.4c0 1.5-1.2 2.8-2.8 2.8H10l-4.6 3.4v-3.5C4.6 16.5 4 15.7 4 14.6Z" />
      <path d="M8 8.8h8M8 12.2h5.2" />
      <IonDot cx={16.4} cy={12.2} r={1.1} />
    </IonGlyph>
  );
}

export function IonWorkspace(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M3.5 7.4c0-1 .8-1.9 1.9-1.9h4l1.9 2.1h7.4c1 0 1.8.8 1.8 1.9v7.7c0 1-.8 1.9-1.9 1.9H5.4c-1 0-1.9-.9-1.9-1.9Z" />
      <path d="M12 11.2 14.2 14 12 16.8 9.8 14Z" />
      <IonDot cx={12} cy={14} r={1} />
    </IonGlyph>
  );
}

export function IonAedi(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M12 3.6 19 7.7v8.6L12 20.4 5 16.3V7.7Z" />
      <path d="M12 7.6 15.6 10v4L12 16.4 8.4 14v-4Z" />
      <IonDot cx={12} cy={12} r={1.35} />
      <path d="M12 3.6v4M12 16.4v4M5 7.7l3.4 2.3M19 7.7l-3.4 2.3" opacity={0.55} />
    </IonGlyph>
  );
}

export function IonConnections(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M9.2 8.4 12 6.6l2.8 1.8v3.4L12 13.6l-2.8-1.8Z" />
      <path d="M12 13.6v3.2M9.2 8.4 5.4 6.8M14.8 8.4l3.8-1.6M12 16.8l-2.6 2.6M12 16.8l2.6 2.6" />
      <IonDot cx={4.8} cy={6.5} r={1.5} />
      <IonDot cx={19.2} cy={6.5} r={1.5} />
      <IonDot cx={9.1} cy={19.7} r={1.2} />
      <IonDot cx={14.9} cy={19.7} r={1.2} />
    </IonGlyph>
  );
}

export function IonSettings(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M12 3.8 18.6 7.6v8.8L12 20.2 5.4 16.4V7.6Z" />
      <path d="M12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2Z" />
      <path d="M12 3.8v2.4M12 17.8v2.4M5.4 7.6l2.1 1.2M16.5 15.2l2.1 1.2M18.6 7.6l-2.1 1.2M7.5 15.2l-2.1 1.2" />
      <IonDot cx={12} cy={12} r={1.25} />
    </IonGlyph>
  );
}

export function IonBrowser(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <circle cx={12} cy={12} r={8.3} />
      <path d="M3.9 12h16.2M12 3.7c2.3 2.2 3.5 5.2 3.5 8.3s-1.2 6.1-3.5 8.3c-2.3-2.2-3.5-5.2-3.5-8.3s1.2-6.1 3.5-8.3Z" />
      <IonDot cx={16.6} cy={8.3} r={1.35} />
    </IonGlyph>
  );
}

export function IonLock(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M6.2 10.6h11.6c.9 0 1.6.7 1.6 1.6v6.2c0 .9-.7 1.6-1.6 1.6H6.2c-.9 0-1.6-.7-1.6-1.6v-6.2c0-.9.7-1.6 1.6-1.6Z" />
      <path d="M8.4 10.6V8a3.6 3.6 0 0 1 7.2 0v2.6" />
      <IonDot cx={12} cy={15.4} r={1.5} />
    </IonGlyph>
  );
}

export function IonMenu(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M4.5 7.2h10.2M4.5 12h15M4.5 16.8h7.8" />
      <IonDot cx={18} cy={16.8} r={1.6} />
    </IonGlyph>
  );
}

export function IonSearch(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M10.8 4.2a6.6 6.6 0 1 0 0 13.2 6.6 6.6 0 0 0 0-13.2Z" />
      <path d="m15.7 15.7 4.1 4.1" />
      <IonDot cx={10.8} cy={10.8} r={1.45} />
    </IonGlyph>
  );
}

export function IonSpark(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M12 3.4 13.9 9l5.6 1.9-5.6 1.9L12 18.4l-1.9-5.6L4.5 10.9 10.1 9Z" />
      <IonDot cx={18.2} cy={5.6} r={1.3} />
    </IonGlyph>
  );
}

export function IonSandbox(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M4.2 8.2 12 4l7.8 4.2v7.6L12 20l-7.8-4.2Z" />
      <path d="M4.2 8.2 12 12.4l7.8-4.2M12 12.4V20" />
      <IonDot cx={12} cy={12.4} r={1.35} />
    </IonGlyph>
  );
}

export function IonAgent(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M12 3.8 18.8 7.7v8.6L12 20.2 5.2 16.3V7.7Z" />
      <path d="m9.4 9.4 2.8 2.6-2.8 2.6M12.8 14.8h2.4" />
      <IonDot cx={16.6} cy={7.2} r={1.35} />
    </IonGlyph>
  );
}

export function IonReview(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M7 4.6h10c1 0 1.8.8 1.8 1.8v11.2c0 1-.8 1.8-1.8 1.8H7c-1 0-1.8-.8-1.8-1.8V6.4c0-1 .8-1.8 1.8-1.8Z" />
      <path d="m8.2 10 1.5 1.5 2.6-3M14 10h2.4M8.4 14.4h3.2M14 14.4h1.8" />
      <IonDot cx={18.4} cy={4.8} r={1.3} />
    </IonGlyph>
  );
}

export function IonTerminal(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M4.4 6.8c0-1 .8-1.8 1.8-1.8h11.6c1 0 1.8.8 1.8 1.8v10.4c0 1-.8 1.8-1.8 1.8H6.2c-1 0-1.8-.8-1.8-1.8Z" />
      <path d="m7.6 9.6 2.8 2.4-2.8 2.4M12.4 14.8h4" />
    </IonGlyph>
  );
}

export function IonOpenFile(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M6.8 4.2h6.6l4.2 4.2v4.4M6.8 4.2c-.9 0-1.6.7-1.6 1.6v12.4c0 .9.7 1.6 1.6 1.6h6" />
      <path d="M13.4 4.2v4.2h4.2M13.8 19.2h5.6M16.8 16.4l2.6 2.8-2.6 2.6" />
      <IonDot cx={6.2} cy={20} r={1.1} />
    </IonGlyph>
  );
}

export function IonAttach(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="m16.8 8.2-6.6 6.6a2.3 2.3 0 0 0 3.2 3.2l7.2-7.2a4 4 0 0 0-5.6-5.6L7.6 12.4a5.6 5.6 0 0 0 7.9 7.9l4.4-4.4" />
    </IonGlyph>
  );
}

export function IonSend(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M20.2 4.2 3.8 10.4l6.2 2.4 2.4 6.2Z" />
      <path d="M10 13.2 20.2 4.2" />
      <IonDot cx={10} cy={13.2} r={1.25} />
    </IonGlyph>
  );
}

export function IonFolder(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M3.6 7.4c0-.9.7-1.6 1.6-1.6h4l1.8 2h7.8c.9 0 1.6.7 1.6 1.6v7.8c0 .9-.7 1.6-1.6 1.6H5.2c-.9 0-1.6-.7-1.6-1.6Z" />
    </IonGlyph>
  );
}

export function IonFolderOpen(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M3.6 8.2c0-.9.7-1.6 1.6-1.6h3.8l1.8 2h6.8c.9 0 1.6.7 1.6 1.6v.8" />
      <path d="M5.2 20.2h12.2c.7 0 1.3-.4 1.5-1.1l1.8-6c.2-.8-.4-1.5-1.2-1.5H6.6c-.7 0-1.3.4-1.5 1.1l-1.8 6c-.2.8.4 1.5 1.2 1.5Z" />
    </IonGlyph>
  );
}

export function IonFile(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M6.6 3.8h7l4.2 4.2v10.4c0 1-.8 1.8-1.8 1.8H6.6c-1 0-1.8-.8-1.8-1.8V5.6c0-1 .8-1.8 1.8-1.8Z" />
      <path d="M13.4 3.8v4.4h4.4" />
    </IonGlyph>
  );
}

export function IonFileText(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M6.6 3.8h7l4.2 4.2v10.4c0 1-.8 1.8-1.8 1.8H6.6c-1 0-1.8-.8-1.8-1.8V5.6c0-1 .8-1.8 1.8-1.8Z" />
      <path d="M13.4 3.8v4.4h4.4M8.2 12h6M8.2 15.6h4.2" />
    </IonGlyph>
  );
}

export function IonFileCode(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M6.6 3.8h7l4.2 4.2v10.4c0 1-.8 1.8-1.8 1.8H6.6c-1 0-1.8-.8-1.8-1.8V5.6c0-1 .8-1.8 1.8-1.8Z" />
      <path d="M13.4 3.8v4.4h4.4M9.6 12.4 7.8 14.4l1.8 2M12.8 12.4l1.8 2-1.8 2" />
    </IonGlyph>
  );
}

export function IonFileImage(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M6.6 3.8h7l4.2 4.2v10.4c0 1-.8 1.8-1.8 1.8H6.6c-1 0-1.8-.8-1.8-1.8V5.6c0-1 .8-1.8 1.8-1.8Z" />
      <path d="M13.4 3.8v4.4h4.4" />
      <circle cx="8.8" cy="12.2" r="1.3" />
      <path d="m7.2 17.6 2.6-2.6 1.8 1.8 1.4-1.2 1.6 2" />
    </IonGlyph>
  );
}

export function IonNote(props: IonIconProps) {
  return (
    <IonGlyph {...props}>
      <path d="M6.6 3.8h7l4.2 4.2v10.4c0 1-.8 1.8-1.8 1.8H6.6c-1 0-1.8-.8-1.8-1.8V5.6c0-1 .8-1.8 1.8-1.8Z" />
      <path d="M13.4 3.8v4.4h4.4M8.4 13.4h4.8M8.4 16.4h3" />
      <IonDot cx={14.2} cy={13.4} r={1.2} />
    </IonGlyph>
  );
}

export function IonChevronRight(props: IonIconProps) {
  return (
    <IonGlyph {...props} strokeWidth={2}>
      <path d="m9.5 6.5 5.5 5.5-5.5 5.5" />
    </IonGlyph>
  );
}

export function IonChevronDown(props: IonIconProps) {
  return (
    <IonGlyph {...props} strokeWidth={2}>
      <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
    </IonGlyph>
  );
}
