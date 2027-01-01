import { mount } from 'svelte';
import { installUtilityMenus } from '../navigation/utility-menus';
import PublicApp from './PublicApp.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('Missing application mount.');

installUtilityMenus();
mount(PublicApp, { target });
