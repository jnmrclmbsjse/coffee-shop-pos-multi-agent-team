import { act, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { cents, OrderStatus, type Order } from '@coffee-shop/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChargeSheet } from '../orders/OrderSettlementDialogs';
import { useTapGuard } from './tap-guard';

const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** The two frames after which the clock starts. */
const show = () => pass(32);

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom stamps events with the date. A browser uses this clock.
  vi.spyOn(Event.prototype, 'timeStamp', 'get').mockImplementation(function (this: Event) {
    const event = this as Event & { stamp?: number };
    return (event.stamp ??= performance.now());
  });
  // Stamped when it is sent, not when somebody reads it.
  const send = EventTarget.prototype.dispatchEvent;
  vi.spyOn(EventTarget.prototype, 'dispatchEvent').mockImplementation(function (
    this: EventTarget,
    event: Event,
  ) {
    void event.timeStamp;
    return send.call(this, event);
  });
});
afterEach(() => {
  fireEvent.blur(window);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Tap guard', () => {
  const onPress = vi.fn();
  beforeEach(() => onPress.mockReset());

  function Late({ about }: { about: string }) {
    const { start, isTooSoon } = useTapGuard();
    useLayoutEffect(start, [start, about]);
    return (
      <button
        type="button"
        onClick={(event) => {
          if (!isTooSoon(event.nativeEvent)) onPress(about);
        }}
      >
        Dismiss
      </button>
    );
  }
  const button = () => screen.getByRole('button');
  const tap = () => {
    fireEvent.pointerDown(button());
    fireEvent.pointerUp(button());
    fireEvent.click(button());
  };

  it('Press_InTheFirst700Ms_IsLost_AndALaterOneWorks', () => {
    render(<Late about="one" />);
    tap();
    show();
    pass(690);
    tap();
    pass(5_000);
    expect(onPress).not.toHaveBeenCalled();
    tap();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('Clock_OnASlowDevice_StartsWhenTheControlIsOnScreen', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    try {
      render(<Late about="one" />);
      pass(3_000);
      tap();
      frames.shift()!(0);
      frames.shift()!(0);
      pass(600);
      tap();
      expect(onPress).not.toHaveBeenCalled();
      pass(600);
      tap();
      expect(onPress).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('LongPress_ThatStartedTooSoon_IsLost', () => {
    render(<Late about="one" />);
    show();
    fireEvent.pointerDown(button());
    pass(2_000);
    fireEvent.pointerUp(button());
    fireEvent.click(button());
    expect(onPress).not.toHaveBeenCalled();
  });

  it('HeldEnter_FromBeforeTheControl_IsLostUntilItIsPressedAgain', () => {
    fireEvent.keyDown(document.body, { key: 'Enter' });
    render(<Late about="one" />);
    for (let time = 0; time < 40; time += 1) {
      pass(50);
      fireEvent.keyDown(button(), { key: 'Enter', repeat: true });
      fireEvent.click(button());
    }
    expect(onPress).not.toHaveBeenCalled();
    fireEvent.keyUp(button(), { key: 'Enter' });
    pass(500);
    fireEvent.keyDown(button(), { key: 'Enter' });
    fireEvent.click(button());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('ClickWithoutAPress_FromAScreenReader_CountsFromTheClick', () => {
    render(<Late about="one" />);
    // A scroll: a press that never became a click.
    fireEvent.pointerDown(document.body);
    fireEvent.pointerCancel(document.body);
    show();
    pass(100);
    fireEvent.click(button());
    expect(onPress).not.toHaveBeenCalled();
    pass(700);
    fireEvent.click(button());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each([[400, 3], [250, 6], [200, 8]])(
    'RunOfPresses_%iMsApart_IsLostUntilAPauseOfHalfASecond',
    (gap, presses) => {
      render(<Late about="one" />);
      show();
      for (let count = 0; count < presses; count += 1) {
        pass(gap);
        tap();
      }
      expect(onPress).not.toHaveBeenCalled();
      pass(500);
      tap();
      expect(onPress).toHaveBeenCalledTimes(1);
    },
  );

  it('Pause_AfterALongLostPress_CountsFromItsEnd', () => {
    render(<Late about="one" />);
    show();
    fireEvent.pointerDown(button());
    pass(1_000);
    fireEvent.pointerUp(button());
    fireEvent.click(button());
    pass(300);
    tap();
    expect(onPress).not.toHaveBeenCalled();
    pass(500);
    tap();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('PressWithoutAnEnd_DoesNotHoldBackALaterClickWithoutAPress', () => {
    fireEvent.pointerDown(document.body);
    render(<Late about="one" />);
    show();
    pass(700);
    fireEvent.click(button());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('ClickWithoutAPress_SoonAfterAnotherClick_IsAPressOfItsOwn', () => {
    render(<Late about="one" />);
    show();
    pass(600);
    // Somewhere else, so the guard ignored nothing.
    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    fireEvent.click(document.body);
    pass(200);
    fireEvent.click(button());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('NewText_InTheSamePlace_StartsTheTimeAgain', () => {
    const { rerender } = render(<Late about="one" />);
    show();
    pass(5_000);
    rerender(<Late about="two" />);
    tap();
    show();
    pass(600);
    tap();
    expect(onPress).not.toHaveBeenCalled();
    pass(500);
    tap();
    expect(onPress).toHaveBeenCalledExactlyOnceWith('two');
  });
});

describe('Charge window', () => {
  const order = {
    dayOrderNumber: 12,
    status: OrderStatus.PARKED,
    totalCents: cents(15_000),
    payments: [],
    lines: [],
  } as unknown as Order;

  it('Complete_InTheFirst700Ms_SendsNothingAndKeepsTheTyping', () => {
    const onComplete = vi.fn();
    render(
      <ChargeSheet
        order={order}
        isSaving={false}
        serverError={null}
        onClose={vi.fn()}
        onComplete={onComplete}
      />,
    );
    show();
    const cash = screen.getByRole('textbox', { name: 'Cash received (optional)' });
    fireEvent.change(cash, { target: { value: '50' } });
    const complete = screen.getByRole('button', { name: 'Complete cash payment' });
    fireEvent.pointerDown(complete);
    fireEvent.click(complete);
    fireEvent.keyDown(cash, { key: 'Enter' });
    fireEvent.submit(cash.closest('form')!);
    expect(onComplete).not.toHaveBeenCalled();
    expect(cash).toHaveValue('50');
    expect(screen.queryByText(/is ₱100\.00 short/)).not.toBeInTheDocument();
    expect(complete).toBeEnabled();
    expect(complete).not.toHaveAttribute('aria-disabled');

    fireEvent.change(cash, { target: { value: '200' } });
    pass(800);
    expect(onComplete).not.toHaveBeenCalled();
    fireEvent.pointerDown(complete);
    fireEvent.click(complete);
    expect(onComplete).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ cashReceivedCents: 20_000 }),
    );
  });
});
