import { Component, NgZone, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonContent, Platform } from '@ionic/angular/standalone';
import OneSignal from 'onesignal-cordova-plugin';

interface BrowserEvent { url?: string; code?: number; data?: { type?: string; url?: string; player_id?: string; phone_number?: string; signed_out?: boolean }; }
interface AppBrowser {
  addEventListener(name: string, callback: (event: BrowserEvent, continueLoad?: (url: string) => void) => void): void;
  executeScript(details: { code: string }, callback?: (result: unknown[]) => void): void;
  close(): void;
  show(): void;
}
interface BrowserPlugin { open(url: string, target: string, options?: string): AppBrowser; }
interface ClickedNotification { id: string; title: string; body: string; type: string; }

@Component({selector:'app-home',templateUrl:'home.page.html',styleUrls:['home.page.scss'],standalone:true,imports:[CommonModule,IonContent]})
export class HomePage implements OnInit, OnDestroy {
  ready=false;
  loading=false;
  opening=false;
  error='';
  offline=false;
  private view='guest';
  theme='light';
  private browser?: AppBrowser;
  private currentUrl='';
  private subscriptionId='';
  private taggedPhone='';
  private identifiedPhone='';
  private pushContextCleared=false;
  private clickedNotification?: ClickedNotification;
  private timeout?: ReturnType<typeof setTimeout>;
  private destination='chat';
  private readonly origin='https://quickhelp.com.ng';
  private readonly resume=()=>this.injectBridge();
  private readonly connectionLost=()=>this.zone.run(()=>{
    if (!this.browser || this.loading) {
      this.cancel();
      this.offline=true;
    }
  });
  private readonly pushChange=(event: {current: {id?: string | null}})=>{this.subscriptionId=event.current.id||'';this.injectBridge();};
  private readonly pushClick=(event: {notification: {notificationId?: string;title?: string;body?: string;additionalData?: object}})=>{
    const notification=event.notification;
    const data=notification.additionalData as {page?: string;action?: string;type?: string}|undefined;
    const text=(value: unknown,max: number)=>typeof value==='string'?value.slice(0,max):'';
    this.clickedNotification={id:text(notification.notificationId,100)||`push-${Date.now()}`,
      title:text(notification.title,255)||'QuickHelp notification',body:text(notification.body,8000),type:text(data?.type,40)||'general'};
    this.zone.run(()=>{
      if(this.ready)this.open('auto',data?.page==='notifications'||data?.action==='open_notifications'?'notifications':'chat');
    });
  };
  constructor(private platform: Platform,private zone: NgZone) {
    try {this.theme=localStorage.getItem('qh-theme')==='dark'?'dark':'light';}catch { /* Default remains light. */ }
    try {
      // Remove the old phone-as-login marker and cached profile data on upgrade.
      for(const key of ['userPhone','email','didiname','lastname','session_inout','session_user','user_session']) localStorage.removeItem(key);
    }catch { /* Authentication is server-side if browser storage is unavailable. */ }
  }
  ngOnInit(): void {
    this.platform.ready().then(()=>{
      this.offline=navigator.onLine===false;
      this.ready=true;
      window.addEventListener('offline',this.connectionLost);
      document.addEventListener('resume',this.resume);
      if(this.platform.is('cordova')){
        this.initPush();
        this.open('guest');
      }
    });
  }
  get nativeApp(): boolean {return this.platform.is('cordova');}
  toggleTheme(): void {this.theme=this.theme==='light'?'dark':'light';try{localStorage.setItem('qh-theme',this.theme);}catch{/* Theme is optional storage. */}}
  private get plugin(): BrowserPlugin|undefined {
    return (window as unknown as {cordova?: {InAppBrowser?: BrowserPlugin}}).cordova?.InAppBrowser;
  }
  open(view='welcome',next='chat'): void {
    if(!this.ready)return;
    this.cancel();
    this.view=view;
    this.destination=next;
    this.error='';
    this.offline=navigator.onLine===false;
    if(this.offline)return;
    this.loading=true;
    const url=view==='guest'
      ? `${this.origin}/chat.php`
      : `${this.origin}/mobile/app-flow2.php?view=${encodeURIComponent(view)}&next=${encodeURIComponent(next)}&theme=${this.theme}`;
    if(!this.platform.is('cordova')) {window.location.assign(url);return;}
    const plugin=this.plugin;
    if(!plugin){this.loading=false;this.error='This installation is missing the secure browser component. Please update the app.';return;}
    const ref=plugin.open(url,'_blank','location=no,hidden=yes,hardwareback=yes,zoom=no,beforeload=get,clearcache=no,clearsessioncache=no');
    this.browser=ref;
    ref.addEventListener('loadstart',event=>{
      if(this.browser!==ref)return;
      this.currentUrl=event.url||'';
    });
    ref.addEventListener('beforeload',(event,continueLoad)=>{
      try {
        const target=new URL(event.url||'');
        if(target.protocol==='https:'&&target.hostname==='accounts.google.com'){plugin.open(target.href,'_system');return;}
        if(target.protocol==='https:'){continueLoad?.(target.href);return;}
        if(['tel:','sms:','mailto:','geo:'].includes(target.protocol))plugin.open(target.href,'_system');
      }catch{/* Reject malformed or executable navigation. */}
    });
    ref.addEventListener('loadstop',event=>{
      if(this.browser!==ref)return;
      this.currentUrl=event.url||'';
      clearTimeout(this.timeout);
      this.installExitBridge(ref);
      ref.show();
      this.injectBridge();
      this.zone.run(()=>{this.loading=false;this.opening=false;});
    });
    ref.addEventListener('loaderror',event=>{
      if(this.browser!==ref)return;
      this.zone.run(()=>{
        this.cancel();
        // Android WebView reports -2 for host lookup and -6 for connect errors.
        this.offline=navigator.onLine===false;
        if(!this.offline){
          this.error=event.code===-2||event.code===-6
            ? 'Check your internet connection and try again.'
            : 'We couldn’t reach QuickHelp. Please try again in a moment.';
        }
      });
    });
    ref.addEventListener('exit',()=>{if(this.browser===ref){clearTimeout(this.timeout);this.browser=undefined;this.zone.run(()=>{this.loading=false;this.opening=false;});}});
    ref.addEventListener('message',event=>{
      if(this.browser!==ref)return;
      if(event.data?.type==='quickhelp-exit'&&this.isQuickHelpHome()){
        this.zone.run(()=>this.exitApp());
        return;
      }
      if(event.data?.type==='quickhelp-signin'&&this.isQuickHelpHome()){
        this.zone.run(()=>this.open('login'));
        return;
      }
      if(!this.isAuthPage())return;
      if(event.data?.type==='quickhelp-session-navigation'
        &&(event.data.url==='/chat.php'||event.data.url==='/mobile/notifications.php')){
        this.zone.run(()=>{
          this.opening=true;
          this.loading=true;
          this.startLoadTimeout(ref);
        });
        return;
      }
      if(event.data?.type==='push-linked'){
        const phone=event.data.phone_number||'';
        if(event.data.player_id!==this.subscriptionId||!/^234[789]\d{9}$/.test(phone))return;
        try {
          if(this.identifiedPhone!==phone){
            OneSignal.login(phone);this.identifiedPhone=phone;this.taggedPhone='';this.pushContextCleared=false;
          }
          if(this.taggedPhone!==phone){OneSignal.User.addTag('phone_number',phone);this.taggedPhone=phone;}
        }catch{/* Retry the tag when the verified device is next acknowledged. */}
        return;
      }
      if(event.data?.type==='push-cleared'){
        if(event.data.signed_out)this.clickedNotification=undefined;
        try {
          if(!this.pushContextCleared){OneSignal.logout();this.pushContextCleared=true;}
          this.identifiedPhone='';this.taggedPhone='';
        }catch{/* Retry clearing this device's user context on the next auth state. */}
        return;
      }
      if(event.data?.type!=='google'||!event.data.url)return;
      try {const target=new URL(event.data.url);if(target.origin==='https://accounts.google.com'&&target.pathname==='/o/oauth2/v2/auth')plugin.open(target.href,'_system');}catch{/* Invalid provider URL. */}
    });
    this.startLoadTimeout(ref);
  }
  retry(): void {this.open(this.view,this.destination);}
  cancel(): void {
    clearTimeout(this.timeout);
    const ref=this.browser;
    this.browser=undefined;
    ref?.close();
    this.loading=false;
    this.opening=false;
    this.currentUrl='';
  }
  exitApp(): void {
    const app=(navigator as Navigator & {app?: {exitApp(): void}}).app;
    this.cancel();
    app?.exitApp();
  }
  private startLoadTimeout(ref: AppBrowser): void {
    clearTimeout(this.timeout);
    this.timeout=setTimeout(()=>this.zone.run(()=>{
      if(this.browser!==ref||!this.loading)return;
      const opening=this.opening;
      this.cancel();
      this.error=opening
        ? 'QuickHelp couldn’t open your session. Please try again.'
        : 'QuickHelp took too long to respond. Please try again.';
    }),20000);
  }
  private isQuickHelpPage(...paths: string[]): boolean {
    try {
      const url=new URL(this.currentUrl);
      return url.origin===this.origin&&paths.includes(url.pathname);
    } catch {return false;}
  }
  private isAuthPage(): boolean {return this.isQuickHelpPage('/mobile/app-flow2.php');}
  private isQuickHelpHome(): boolean {return this.isQuickHelpPage('/','/index.php','/chat.php');}
  private installExitBridge(ref: AppBrowser): void {
    if(!this.isQuickHelpHome())return;
    ref.executeScript({code:`(() => {
      const bridge=window.webkit?.messageHandlers?.cordova_iab;
      if(!bridge||window.qhExitBridgeInstalled)return;
      window.qhExitBridgeInstalled=true;
      document.addEventListener('click',event=>{
        const target=event.target;
        if(target.closest?.('#quitButton, #quitButtonNav, #quitButtonHeader')){
          event.preventDefault();
          bridge.postMessage(JSON.stringify({type:'quickhelp-exit'}));
          return;
        }
        const control=target.closest?.('[onclick]');
        if(control?.getAttribute('onclick')?.trim()!=="openModal('modal-login')")return;
        event.preventDefault();
        event.stopImmediatePropagation();
        bridge.postMessage(JSON.stringify({type:'quickhelp-signin'}));
      },true);
    })();`});
  }
  private injectBridge(): void {
    if(!this.browser||!this.isAuthPage())return;
    this.browser.executeScript({code:`window.qhNativeDevice?.(${JSON.stringify(this.subscriptionId)});window.qhNativeNotification?.(${JSON.stringify(this.clickedNotification||null)});window.qhNativeStart?.();window.qhResume?.();`});
  }
  private initPush(): void {
    try {
      OneSignal.initialize('4c49cb8c-16d6-4d3b-826e-c11fc151bcaf');
      this.subscriptionId=OneSignal.User.pushSubscription.id||'';
      OneSignal.User.pushSubscription.addEventListener('change',this.pushChange);
      OneSignal.Notifications.addEventListener('click',this.pushClick);
      // Permission is requested on a user action, not while the splash screen is showing.
    }catch{/* Push availability must not block authentication. */}
  }
  enableNotifications(): void {OneSignal.Notifications.requestPermission(true).catch(()=>undefined);}
  ngOnDestroy(): void {
    this.cancel();window.removeEventListener('offline',this.connectionLost);document.removeEventListener('resume',this.resume);
    if(this.platform.is('cordova')){try{OneSignal.User.pushSubscription.removeEventListener('change',this.pushChange);OneSignal.Notifications.removeEventListener('click',this.pushClick);}catch{/* Optional native cleanup. */}}
  }
}
