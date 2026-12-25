// Page "Admin Dashboard": a normal page used to try the dashboard on the test site.
// Editor: one custom element, tag `lilika-admin`, element ID `lilikaAdmin`
// (source file public/custom-elements/lilika-admin.js). See public/adminPage.js.
import { initAdminPage } from 'public/adminPage.js';

$w.onReady(function () {
    initAdminPage($w);
});
