import { createRouter, createWebHashHistory } from 'vue-router'

// Hash history keeps deep links working under Capacitor (file://) and Electron (app://) as well as on Vercel.
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'dashboard', component: () => import('./views/DashboardView.vue') },
    { path: '/customers', name: 'customers', component: () => import('./views/CustomersView.vue') },
    { path: '/projects/new', name: 'project-new', component: () => import('./views/ProjectFormView.vue') },
    { path: '/projects/:id', name: 'project', component: () => import('./views/ProjectFormView.vue'), props: true },
    // 2D site workspace: roof outline, obstacles, automatic module placement, rooftop analysis.
    { path: '/projects/:id/site', name: 'project-site', component: () => import('./views/SiteView.vue'), props: true },
    { path: '/projects/:id/report', name: 'project-report', component: () => import('./views/ReportView.vue'), props: true },
    { path: '/equipment', name: 'equipment', component: () => import('./views/EquipmentView.vue') },
    // The 3D designer bound to a project (its own saved design), or free play without a project.
    { path: '/projects/:id/design', name: 'project-design', component: () => import('./views/DesignerView.vue'), props: true },
    { path: '/designer', name: 'designer', component: () => import('./views/DesignerView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
