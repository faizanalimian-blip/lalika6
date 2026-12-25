// Page "Admin": the dashboard page that shows in the Wix dashboard (the owner's back office).
// Editor: one custom element, tag `lilika-admin`, element ID `lilikaAdmin`
// (source file public/custom-elements/lilika-admin.js). See public/adminPage.js.
import { initAdminPage } from 'public/adminPage.js';

$w.onReady(function () {
    initAdminPage($w);
});
