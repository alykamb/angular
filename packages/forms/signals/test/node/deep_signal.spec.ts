/**
 * @license
 * Copyright Google LLC All Rights Reserved.
 *
 * Use of this source code is governed by an MIT-style license that can be
 * found in the LICENSE file at https://angular.dev/license
 */

import {computed, signal, WritableSignal} from '@angular/core';
import {SIGNAL} from '@angular/core/primitives/signals';
import {deepSignal} from '../../src/util/deep_signal';

describe('deepSignal', () => {
  it('should allow reading and writing', () => {
    const source = signal({foo: 'bar'});
    const prop = signal('foo' as const);
    const deep = deepSignal(source, prop);

    expect(deep()).toBe('bar');
    deep.set('baz');
    expect(deep()).toBe('baz');
    expect(source().foo).toBe('baz');
  });

  it('should optimize sets with same value on objects', () => {
    const source = signal({foo: 'bar'});
    const prop = signal('foo' as const);
    const deep = deepSignal(source, prop);

    let sourceTriggerCount = 0;
    const derived = computed(() => {
      source();
      sourceTriggerCount++;
      return source().foo;
    });

    // Initial evaluation
    derived();
    expect(sourceTriggerCount).toBe(1);

    // Set to different value
    deep.set('baz');
    derived();
    expect(deep()).toBe('baz');
    expect(source().foo).toBe('baz');
    expect(sourceTriggerCount).toBe(2);

    // Set to SAME value
    deep.set('baz');
    derived();
    expect(sourceTriggerCount).toBe(2); // Should STILL be 2 if optimization works
  });

  it('should optimize sets with same value on arrays', () => {
    const source = signal(['a', 'b', 'c']);
    const prop = signal(1); // index 1, value 'b'
    const deep = deepSignal(source, prop);

    let sourceTriggerCount = 0;
    const derived = computed(() => {
      source();
      sourceTriggerCount++;
      return source()[1];
    });

    // Initial evaluation
    derived();
    expect(sourceTriggerCount).toBe(1);

    // Set to different value
    deep.set('x');
    derived();
    expect(deep()).toBe('x');
    expect(source()[1]).toBe('x');
    expect(sourceTriggerCount).toBe(2);

    // Set to SAME value
    deep.set('x');
    derived();
    expect(sourceTriggerCount).toBe(2); // Should STILL be 2 if optimization works
  });

  describe('waking readers', () => {
    function counted<T>(read: () => T) {
      let runs = 0;
      const value = computed(() => {
        runs++;
        return read();
      });
      return {value, runs: () => runs};
    }

    it('should only wake the readers of the property that was written', () => {
      const source = signal({a: '', b: '', c: ''});
      const a = deepSignal(source, signal('a' as const));
      const b = deepSignal(source, signal('b' as const));
      const c = deepSignal(source, signal('c' as const));
      const readers = [a, b, c].map((deep) => counted(() => deep()));
      readers.forEach((reader) => reader.value());

      b.set('x');
      readers.forEach((reader) => reader.value());

      expect(readers.map((reader) => reader.runs())).toEqual([1, 2, 1]);
      expect(source()).toEqual({a: '', b: 'x', c: ''});
    });

    it('should wake every reader when the source is written from outside', () => {
      const source = signal({a: '', b: ''});
      const a = deepSignal(source, signal('a' as const));
      const b = deepSignal(source, signal('b' as const));
      const readers = [a, b].map((deep) => counted(() => deep()));
      readers.forEach((reader) => reader.value());

      source.set({a: 'x', b: 'y'});

      expect(readers.map((reader) => reader.value())).toEqual(['x', 'y']);
    });

    it('should see another property that a transforming source changed in the same write', () => {
      const base = signal({a: '', b: ''});
      const source = Object.assign(() => base(), {
        set: (value: {a: string; b: string}) =>
          base.set(value.a === 'hide' ? {...value, b: 'reset'} : value),
        update: (fn: (value: {a: string; b: string}) => {a: string; b: string}) =>
          source.set(fn(base())),
        asReadonly: () => base.asReadonly(),
      }) as unknown as WritableSignal<{a: string; b: string}>;
      (source as any)[SIGNAL] = (base as any)[SIGNAL];
      const a = deepSignal(source, signal('a' as const));
      const b = deepSignal(source, signal('b' as const));
      const reader = counted(() => b());
      reader.value();

      a.set('hide');

      expect(reader.value()).toBe('reset');
      expect(b()).toBe('reset');
    });

    it('should follow a property key signal', () => {
      const source = signal({a: 'one', b: 'two'});
      const prop = signal<'a' | 'b'>('a');
      const deep = deepSignal(source, prop);
      const reader = counted(() => deep());

      expect(reader.value()).toBe('one');

      prop.set('b');
      expect(reader.value()).toBe('two');

      deep.set('changed');
      expect(reader.value()).toBe('changed');
      expect(source()).toEqual({a: 'one', b: 'changed'});
    });
  });
});
