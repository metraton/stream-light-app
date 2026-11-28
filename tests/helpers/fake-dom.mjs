// The slice of the DOM the panel builders touch, enough to build a section and
// click its buttons under node --test. Not a DOM: no layout, no CSS, no events beyond click.

class FakeClassList {
    constructor() { this.names = new Set(); }
    add(...names) { names.forEach(n => this.names.add(n)); }
    remove(...names) { names.forEach(n => this.names.delete(n)); }
    contains(name) { return this.names.has(name); }
    toggle(name, force = !this.names.has(name)) {
        if (force) this.names.add(name);
        else this.names.delete(name);
        return force;
    }
}

class FakeStyle {
    constructor() { this.props = new Map(); }
    setProperty(name, value) { this.props.set(name, String(value)); }
    removeProperty(name) { this.props.delete(name); }
    getPropertyValue(name) { return this.props.get(name) ?? ''; }
}

class FakeElement {
    constructor(tagName) {
        this.tagName = tagName.toUpperCase();
        this.children = [];
        this.parentElement = null;
        this.classList = new FakeClassList();
        this.style = new FakeStyle();
        this.listeners = new Map();
        this.ownText = '';
    }

    get className() { return [...this.classList.names].join(' '); }
    set className(value) {
        this.classList = new FakeClassList();
        this.classList.add(...String(value).split(/\s+/).filter(Boolean));
    }

    get textContent() { return this.ownText + this.children.map(c => c.textContent).join(''); }
    set textContent(value) {
        this.replaceChildren();
        this.ownText = String(value);
    }

    set innerHTML(value) {
        this.replaceChildren();
        this.ownText = String(value);
    }

    appendChild(child) {
        child.parentElement?.children.splice(child.parentElement.children.indexOf(child), 1);
        child.parentElement = this;
        this.children.push(child);
        return child;
    }
    append(...nodes) { nodes.forEach(n => this.appendChild(n)); }
    replaceChildren(...nodes) {
        this.children.forEach(c => { c.parentElement = null; });
        this.children = [];
        this.ownText = '';
        this.append(...nodes);
    }
    remove() { this.parentElement?.children.splice(this.parentElement.children.indexOf(this), 1); }

    addEventListener(type, handler) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(handler);
    }
    /** Run this element's `type` listeners with a plain event (no bubbling). */
    fire(type) {
        const event = { shiftKey: false, target: this, stopPropagation() {}, preventDefault() {} };
        (this.listeners.get(type) ?? []).forEach(h => h(event));
    }
    click() { this.fire('click'); }

    /** Elements below this one, depth first, that carry class `name`. */
    findAll(name) {
        return this.children.flatMap(c => [...(c.classList.contains(name) ? [c] : []), ...c.findAll(name)]);
    }
    querySelector(selector) {
        if (!selector.startsWith('.')) throw new Error(`fake DOM supports only .class selectors, got ${selector}`);
        return this.findAll(selector.slice(1))[0] ?? null;
    }
    querySelectorAll(selector) {
        return this.findAll(selector.slice(1));
    }
}

/** Install a fake `document` (and the browser globals the panel reads) on globalThis; returns it. */
export function installFakeDom() {
    const document = {
        body: new FakeElement('body'),
        activeElement: null,
        createElement: tag => new FakeElement(tag),
    };
    globalThis.document = document;
    globalThis.requestAnimationFrame ??= () => 0;
    globalThis.cancelAnimationFrame ??= () => {};
    return document;
}
