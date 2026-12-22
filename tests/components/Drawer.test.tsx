import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Drawer } from '../../src/components/ui/Drawer';
import { useUiStore } from '../../src/store';

describe('Drawer', () => {
  beforeEach(() => {
    useUiStore.setState({ drawer: null });
    render(
      <>
        <button type="button" aria-controls="drawer-filters">Filters tab</button>
        <Drawer id="filters" title="Filters" summary="3 aircraft"><input aria-label="Inside" /></Drawer>
      </>,
    );
  });
  afterEach(() => {
    cleanup();
    act(() => useUiStore.setState({ drawer: null }));
  });

  it('keeps its contents mounted but unreachable while closed', async () => {
    const user = userEvent.setup();
    const input = screen.getByLabelText('Inside');
    expect(input.closest('aside')).toHaveAttribute('inert');
    act(() => useUiStore.getState().setDrawer('filters'));
    expect(input.closest('aside')).not.toHaveAttribute('inert');
    expect(screen.getByRole('heading', { name: 'Filters' })).toHaveFocus();
    await user.type(input, 'kept');
    act(() => useUiStore.getState().setDrawer(null));
    expect(input).toHaveValue('kept');
  });

  it('closes on Escape and returns focus to the button that opens it', async () => {
    act(() => useUiStore.getState().setDrawer('filters'));
    await userEvent.keyboard('{Escape}');
    expect(useUiStore.getState().drawer).toBeNull();
    expect(screen.getByRole('button', { name: 'Filters tab' })).toHaveFocus();
  });

  it('closes from its own button', async () => {
    act(() => useUiStore.getState().setDrawer('filters'));
    await userEvent.click(screen.getByRole('button', { name: 'Close filters' }));
    expect(useUiStore.getState().drawer).toBeNull();
  });
});
