import { mount } from 'svelte';
import PublicApp from './PublicApp.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('Missing application mount.');

mount(PublicApp, { target });
