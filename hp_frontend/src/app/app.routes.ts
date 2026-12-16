import { Routes } from '@angular/router';
export const routes:Routes=[
  {path:'display',loadComponent:()=>import('./features/display').then(m=>m.Display)},
  {path:'chat',loadComponent:()=>import('./features/chat').then(m=>m.Chat)},
  {path:'**',redirectTo:'chat'},
];
