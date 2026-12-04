/**
 * @license
 * Copyright Google LLC All Rights Reserved.
 *
 * Use of this source code is governed by an MIT-style license that can be
 * found in the LICENSE file at https://angular.dev/license
 */

import {computed, Injector, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {form, hidden, validate} from '../../public_api';

describe('form updates by key', () => {
  function counted<T>(read: () => T) {
    let runs = 0;
    const value = computed(() => {
      runs++;
      return read();
    });
    return {value, runs: () => runs};
  }

  it('should only recompute the readers of the field that was written', () => {
    const model = signal({a: '', b: '', c: ''});
    const f = form(model, {injector: TestBed.inject(Injector)});
    const readers = [f.a, f.b, f.c].map((field) => counted(() => field().value()));
    readers.forEach((reader) => reader.value());

    f.b().value.set('x');
    readers.forEach((reader) => reader.value());

    expect(readers.map((reader) => reader.runs())).toEqual([1, 2, 1]);
    expect(model()).toEqual({a: '', b: 'x', c: ''});
  });

  it('should show a write to the model from outside at once', () => {
    const model = signal({a: '', b: ''});
    const f = form(model, {injector: TestBed.inject(Injector)});
    const reader = counted(() => f.a().value());
    reader.value();

    model.set({a: 'x', b: 'y'});

    expect(f.a().value()).toBe('x');
    expect(f.b().value()).toBe('y');
    expect(reader.value()).toBe('x');
  });

  it('should only recompute the readers in the group that was written', () => {
    const model = signal({group: {a: '', b: 'keep'}, other: 'keep'});
    const f = form(model, {injector: TestBed.inject(Injector)});
    const readers = [
      counted(() => f.group.a().value()),
      counted(() => f.group.b().value()),
      counted(() => f.other().value()),
    ];
    readers.forEach((reader) => reader.value());

    f.group.a().value.set('x');
    readers.forEach((reader) => reader.value());

    expect(readers.map((reader) => reader.runs())).toEqual([2, 1, 1]);
    expect(model().group).toEqual({a: 'x', b: 'keep'});
  });

  it('should drop a field whose value becomes undefined and bring it back', () => {
    const model = signal<{a?: string; b: string}>({a: 'x', b: 'keep'});
    const f = form(model, {injector: TestBed.inject(Injector)});

    f.a!().value.set(undefined);
    expect(f.a).toBeUndefined();

    model.update((current) => ({...current, a: 'back'}));
    expect(f.a!().value()).toBe('back');
    expect(f.b().value()).toBe('keep');
  });

  it('should follow rows that are written, added, and removed', () => {
    const model = signal({rows: [{x: '1'}, {x: '2'}]});
    const f = form(model, {injector: TestBed.inject(Injector)});

    f.rows[1].x().value.set('two');
    model.update((current) => ({rows: [...current.rows, {x: '3'}]}));
    model.update((current) => ({rows: current.rows.slice(1)}));

    expect([f.rows[0].x().value(), f.rows[1].x().value()]).toEqual(['two', '3']);
  });

  it('should keep rules that read another field up to date', () => {
    const model = signal({a: '', b: ''});
    const f = form(
      model,
      (path) => {
        hidden(path.b, ({valueOf}) => valueOf(path.a) === 'x');
        validate(path.b, ({valueOf}) => (valueOf(path.a) === 'bad' ? {kind: 'bad'} : undefined));
      },
      {injector: TestBed.inject(Injector)},
    );
    const isHidden = counted(() => f.b().hidden());
    expect(isHidden.value()).toBe(false);

    f.a().value.set('x');
    expect(isHidden.value()).toBe(true);

    f.a().value.set('bad');
    expect(f.b().hidden()).toBe(false);
    expect(f.b().errors().length).toBe(1);
  });
});
