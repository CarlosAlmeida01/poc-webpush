import { NgModule } from "@angular/core";
import { RouterModule, Routes } from "@angular/router";
import { ClientPageComponent } from "./client-page.component";
import { ServerPageComponent } from "./server-page.component";
import { ServerSsePageComponent } from "./server-sse-page.component";

const routes: Routes = [
  { path: "", pathMatch: "full", redirectTo: "client" },
  { path: "client", component: ClientPageComponent },
  { path: "server", component: ServerPageComponent },
  { path: "server-sse", component: ServerSsePageComponent },
  { path: "**", redirectTo: "client" }
];

@NgModule({
  imports: [RouterModule.forRoot(routes)],
  exports: [RouterModule]
})
export class AppRoutingModule {}
