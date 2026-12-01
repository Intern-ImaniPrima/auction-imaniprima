import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { focusFormError } from './form-error-focus';
describe('Long form error recovery', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    jest.restoreAllMocks();
  });
  it('focuses the first invalid control rather than leaving focus on the submit button', () => {
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    const form = document.createElement('form');
    form.innerHTML =
      '<input disabled class="ng-invalid"><input id="first" class="ng-invalid"><input class="ng-invalid"><button>Terbitkan</button>';
    document.body.append(form);
    form.querySelector('button')?.focus();
    focusFormError(form);
    expect(document.activeElement?.id).toBe('first');
  });
  it('does not focus an invalid control behind the open dialog', () => {
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    const root = document.createElement('div');
    root.innerHTML =
      '<input id="background" class="ng-invalid"><dialog open><input id="in-dialog" class="ng-invalid"></dialog>';
    document.body.append(root);
    focusFormError(root);
    expect(document.activeElement?.id).toBe('in-dialog');
  });
});
