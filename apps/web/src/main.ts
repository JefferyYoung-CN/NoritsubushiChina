import { createApp } from 'vue';
import App from './App.vue';
import { trackFocusInput } from './focus-input';
import './style.css';

const app = createApp(App);
app.onUnmount(trackFocusInput(document));
app.mount('#app');
