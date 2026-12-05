import { mount } from 'svelte';
import App from './app/App.svelte';
import './styles/global.css';
import './styles/crm-design-system.css';

const app = mount(App, {
  target: document.getElementById('app')!
});

export default app;