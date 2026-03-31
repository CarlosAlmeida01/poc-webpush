import { CommonModule } from "@angular/common";
import { HttpClientModule } from "@angular/common/http";
import { NgModule } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { BrowserModule } from "@angular/platform-browser";
import { BrowserAnimationsModule } from "@angular/platform-browser/animations";
import { PoModule } from "@po-ui/ng-components";

import { AppComponent } from "./app.component";
import { AppRoutingModule } from "./app-routing.module";
import { ClientPageComponent } from "./client-page.component";
import { ServerPageComponent } from "./server-page.component";
import { ServerSsePageComponent } from "./server-sse-page.component";

@NgModule({
  declarations: [
    AppComponent,
    ClientPageComponent,
    ServerPageComponent,
    ServerSsePageComponent
  ],
  imports: [
    BrowserModule,
    BrowserAnimationsModule,
    CommonModule,
    FormsModule,
    HttpClientModule,
    PoModule,
    AppRoutingModule
  ],
  providers: [],
  bootstrap: [AppComponent]
})
export class AppModule {}
