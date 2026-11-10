import { Directive, input } from '@angular/core';

import { drawIcon } from '../icon/draw-icon';
import { SHELL_ICONS, SHELL_ICON_SELECTOR } from './shell-icon-data';

// Draws the icons of the always-loaded shell (header, navigation, category menu) exactly like
// AppIcon, but from a data file that holds only the shell's icons. AppIcon carries every icon of
// the app, so importing it from the shell would pull all of them into the initial bundle.
@Directive({
  selector: SHELL_ICON_SELECTOR,
  host: {
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: '0 0 24 24',
    fill: 'currentColor',
    class: 'icon',
    '[attr.width]': 'size()',
    '[attr.height]': 'size()',
  },
})
export class ShellIcon {
  readonly size = input<number | string>(24);

  constructor() {
    drawIcon(SHELL_ICONS);
  }
}
