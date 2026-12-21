import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { RouterModule, Routes } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { ContactSummaryComponent } from '../../components/contact-summary/contact-summary.component';
import { MessageFormComponent } from '../../components/message-form/message-form.component';
import { LayoutModule } from '../../modules/layout.module';
import { ContactComponent } from './contact.component';

const routes: Routes = [{ path: '', component: ContactComponent }];

/**
 * Lazy: the contact page is the only one with a form, so @angular/forms and the form code
 * stay out of the bundle every other page downloads and hydrates.
 */
@NgModule({
  declarations: [ContactComponent, MessageFormComponent, ContactSummaryComponent],
  imports: [CommonModule, ReactiveFormsModule, TranslateModule, LayoutModule, RouterModule.forChild(routes)],
})
export class ContactModule {}
