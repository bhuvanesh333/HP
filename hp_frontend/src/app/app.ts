import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ReactiveFormsModule, FormControl, Validators } from '@angular/forms';
import { ChatStore } from './core/chat-store';

@Component({selector:'app-root',imports:[RouterOutlet,ReactiveFormsModule],templateUrl:'./app.html'})
export class App {
  store=inject(ChatStore);
  loginToken=new FormControl('',{nonNullable:true,validators:Validators.required});
  constructor(){void this.store.restore();}
  login(){void this.store.login(this.loginToken.value);this.loginToken.reset();}
}
