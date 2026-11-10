import { Directive, input } from '@angular/core';

import { drawIcon } from './draw-icon';
import { ICONS, ICON_SELECTOR } from './icon-data';

// Every icon of the pages: <svg iconArrowRightS size="16"></svg>, with the Remix Icon name after
// `icon`. The shell (header, navigation, category menu) uses ShellIcon so this data stays out of
// the initial bundle. Run `npm run icons` after using a new icon.
@Directive({
  selector: ICON_SELECTOR,
  host: {
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: '0 0 24 24',
    fill: 'currentColor',
    class: 'icon',
    '[attr.width]': 'size()',
    '[attr.height]': 'size()',
  },
})
export class AppIcon {
  readonly size = input<number | string>(24);

  constructor() {
    drawIcon(ICONS);
  }
}
