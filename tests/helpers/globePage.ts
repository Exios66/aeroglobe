interface Rect {
  left?: number;
  top?: number;
  width: number;
  height: number;
}

/** Gives an element the size and place that jsdom, which has no layout, leaves at zero. */
export function place(element: HTMLElement, { left = 0, top = 0, width, height }: Rect): HTMLElement {
  for (const [name, value] of Object.entries({ offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height })) {
    Object.defineProperty(element, name, { value, configurable: true });
  }
  return element;
}

/** The parts of the page that the camera measures: the globe's canvas and the title over it. */
export function globePage(area: Rect, titleHeight: number, canvas = document.createElement('canvas')) {
  const shell = document.createElement('div');
  shell.className = 'shell';
  const add = (className: string, rect: Rect, parent: HTMLElement = shell, tag = 'div') => {
    const element = place(document.createElement(tag), rect);
    element.className = className;
    parent.append(element);
    return element;
  };
  add('globe-area', area).append(canvas);
  for (const [name, value] of [['clientWidth', area.width], ['clientHeight', area.height]] as const) {
    Object.defineProperty(canvas, name, { value, configurable: true });
  }
  const title = add('top-bar-grid', { width: area.width, height: titleHeight });
  return { shell, canvas, title, add };
}
