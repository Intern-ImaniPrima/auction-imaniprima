import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AppModal } from './modal';

@Component({
  imports: [AppModal],
  template:
    '<dialog appModal [modalBusy]="busy()" (modalDismiss)="dismiss()"><button>Batal</button><button>Simpan</button></dialog>',
})
class Host {
  readonly busy = signal(false);
  readonly dismiss = jest.fn();
}

describe('Native modal boundary', () => {
  let fixture: ComponentFixture<Host>;
  let dialog: HTMLDialogElement;
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [Host] });
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    dialog = fixture.nativeElement.querySelector('dialog');
  });
  it('leaves closing to the owning state rather than silently closing the DOM', () => {
    const event = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.dismiss).toHaveBeenCalledTimes(1);
  });
  it('prevents cancellation while an action is being committed', () => {
    fixture.componentInstance.busy.set(true);
    fixture.detectChanges();
    const event = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.dismiss).not.toHaveBeenCalled();
  });
  it('wraps Tab at either end while excluding disabled controls', () => {
    dialog.open = true;
    const buttons = dialog.querySelectorAll('button');
    for (const button of buttons)
      jest.spyOn(button, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    buttons[1].focus();
    const forward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    buttons[1].dispatchEvent(forward);
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(buttons[0]);
    buttons[0].dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(buttons[1]);
    buttons[0].disabled = true;
    buttons[1].dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(buttons[1]);
  });
  it('does not treat a click inside the dialog or a keyboard click as a backdrop click', () => {
    jest
      .spyOn(dialog, 'getBoundingClientRect')
      .mockReturnValue({ left: 20, top: 20, right: 100, bottom: 100 } as DOMRect);
    dialog.dispatchEvent(new MouseEvent('click', { clientX: 40, clientY: 40, detail: 1 }));
    dialog.dispatchEvent(new MouseEvent('click', { clientX: 0, clientY: 0, detail: 0 }));
    expect(fixture.componentInstance.dismiss).not.toHaveBeenCalled();
    dialog.dispatchEvent(new MouseEvent('click', { clientX: 5, clientY: 5, detail: 1 }));
    expect(fixture.componentInstance.dismiss).toHaveBeenCalledTimes(1);
  });
});
