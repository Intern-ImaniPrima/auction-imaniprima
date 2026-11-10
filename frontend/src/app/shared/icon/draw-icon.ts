import { ElementRef, Renderer2, inject } from '@angular/core';

export type IconPaths = Record<string, { name: string; paths: string[] }>;

// Draws the Remix Icon path of the host's `icon<Name>` attribute into the <svg>. Call it from a
// directive constructor. An icon with an aria-label is announced as an image; every other icon
// is decoration next to its text and stays hidden from assistive technology.
export function drawIcon(icons: IconPaths): void {
  const host = inject<ElementRef<SVGElement>>(ElementRef).nativeElement;
  const renderer = inject(Renderer2);
  const key = host
    .getAttributeNames()
    .map((name) => name.toLowerCase())
    .find((name) => name.startsWith('icon') && name.length > 4)
    ?.slice(4);
  const icon = key ? icons[key] : undefined;
  if (host.hasAttribute('aria-label')) {
    renderer.setAttribute(host, 'role', 'img');
  } else if (!host.hasAttribute('aria-hidden')) {
    renderer.setAttribute(host, 'aria-hidden', 'true');
  }
  if (!icon) return;
  renderer.addClass(host, `icon-${icon.name}`);
  for (const d of icon.paths) {
    const path = renderer.createElement('path', 'svg');
    renderer.setAttribute(path, 'd', d);
    renderer.appendChild(host, path);
  }
}
