import { useEffect, useRef, type ReactNode } from 'react';

/** Moves the focus to the title of a new page, so that a screen reader announces the change. */
export function PageTitle({ children }: { children: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <h1 ref={title} tabIndex={-1} dir="auto">
      {children}
    </h1>
  );
}
