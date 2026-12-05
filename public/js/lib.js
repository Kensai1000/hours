import { h, render, Fragment } from '../vendor/preact.mjs';
import { useState, useEffect, useMemo, useRef, useCallback } from '../vendor/hooks.mjs';
import htm from '../vendor/htm.mjs';

export const html = htm.bind(h);
export { h, render, Fragment, useState, useEffect, useMemo, useRef, useCallback };
