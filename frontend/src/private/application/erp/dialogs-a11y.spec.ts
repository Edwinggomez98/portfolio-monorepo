import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ErpProductsComponent } from './products/erp-products.component';
import { ErpOrdersComponent } from './orders/erp-orders.component';
import { ErpAuditComponent } from './audit/erp-audit.component';
import { ErpAuthService } from '../../infrastructure/services/erp-auth.service';
import { ErpProductsService } from '../../infrastructure/services/erp-products.service';
import { ErpOrdersService } from '../../infrastructure/services/erp-orders.service';
import { ErpAdminService } from '../../infrastructure/services/erp-admin.service';

const authStub = { isAdmin: true, user: () => null };

describe('F4-02: diálogos y formularios accesibles en vistas', () => {
  it('products: errores de campo anunciados y archivado solo tras confirmar', async () => {
    const productsSvc = {
      list: jasmine.createSpy('list').and.returnValue(of({ items: [], total: 0 })),
      archive: jasmine.createSpy('archive').and.returnValue(of({})),
      create: jasmine.createSpy('create'),
      update: jasmine.createSpy('update'),
      moves: jasmine.createSpy('moves').and.returnValue(of([])),
      adjustStock: jasmine.createSpy('adjustStock'),
    };
    await TestBed.configureTestingModule({
      imports: [ErpProductsComponent],
      providers: [
        provideRouter([]),
        { provide: ErpAuthService, useValue: authStub },
        { provide: ErpProductsService, useValue: productsSvc },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ErpProductsComponent);
    const component = fixture.componentInstance;
    fixture.detectChanges();

    component.openCreate();
    fixture.detectChanges();
    component.save();
    fixture.detectChanges();

    expect(component.formErrors().sku).toBeTruthy();
    expect(component.formErrors().name).toBeTruthy();
    expect(productsSvc.create).not.toHaveBeenCalled();
    const skuInput = fixture.nativeElement.querySelector('#product-sku') as HTMLInputElement;
    expect(skuInput.getAttribute('aria-invalid')).toBe('true');
    expect(skuInput.getAttribute('aria-describedby')).toBe('product-sku-error');
    expect(fixture.nativeElement.querySelector('#product-sku-error').getAttribute('role')).toBe('alert');

    const product = {
      id: 7,
      sku: 'SKU-7',
      name: 'Test',
      description: '',
      priceCents: 100,
      stock: 3,
      minStock: 1,
      archivedAt: null,
    };
    component.archive(product as never);
    fixture.detectChanges();
    expect(productsSvc.archive).not.toHaveBeenCalled();
    const dialogs = Array.from(fixture.nativeElement.querySelectorAll('dialog')) as HTMLDialogElement[];
    expect(dialogs.some((d) => d.open)).toBeTrue();

    component.confirmArchive();
    fixture.detectChanges();
    expect(productsSvc.archive).toHaveBeenCalledWith(7);
  });

  it('orders: valida customer y líneas con labels y errores asociados', async () => {
    const ordersSvc = {
      list: jasmine.createSpy('list').and.returnValue(of({ items: [], total: 0 })),
      create: jasmine.createSpy('create'),
      get: jasmine.createSpy('get'),
      transition: jasmine.createSpy('transition'),
    };
    const productsSvc = {
      list: jasmine.createSpy('list').and.returnValue(of({ items: [], total: 0 })),
    };
    await TestBed.configureTestingModule({
      imports: [ErpOrdersComponent],
      providers: [
        provideRouter([]),
        { provide: ErpAuthService, useValue: authStub },
        { provide: ErpOrdersService, useValue: ordersSvc },
        { provide: ErpProductsService, useValue: productsSvc },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ErpOrdersComponent);
    const component = fixture.componentInstance;
    fixture.detectChanges();

    component.openCreate();
    fixture.detectChanges();
    component.create();
    fixture.detectChanges();

    expect(ordersSvc.create).not.toHaveBeenCalled();
    expect(component.customerError()).toContain('required');
    expect(component.lineErrors()[0]?.productId).toContain('Select');
    expect(component.createError()).toContain('at least one');
    const customer = fixture.nativeElement.querySelector('#order-customer') as HTMLInputElement;
    expect(customer.getAttribute('aria-invalid')).toBe('true');
    expect(customer.getAttribute('aria-describedby')).toBe('order-customer-error');
    expect(fixture.nativeElement.querySelector('#order-customer-error').getAttribute('role')).toBe('alert');
    const select = fixture.nativeElement.querySelector('#order-product-0') as HTMLSelectElement;
    expect(select.getAttribute('aria-describedby')).toBe('order-product-0-error');
    expect(fixture.nativeElement.querySelector('#order-product-0-error').textContent).toContain('Select');
  });

  it('audit: el reset pide confirmación en diálogo antes de ejecutar', async () => {
    const adminSvc = {
      audit: jasmine.createSpy('audit').and.returnValue(of({ items: [], total: 0 })),
      resetJobRuns: jasmine.createSpy('resetJobRuns').and.returnValue(of([])),
      runReset: jasmine.createSpy('runReset').and.returnValue(of({ ok: true })),
    };
    await TestBed.configureTestingModule({
      imports: [ErpAuditComponent],
      providers: [
        provideRouter([]),
        { provide: ErpAdminService, useValue: adminSvc },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ErpAuditComponent);
    const component = fixture.componentInstance;
    fixture.detectChanges();

    component.openReset();
    fixture.detectChanges();
    expect(adminSvc.runReset).not.toHaveBeenCalled();
    const dialog = fixture.nativeElement.querySelector('dialog[open]') as HTMLDialogElement;
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain('clears orders, invoices and audit log');

    component.runReset();
    fixture.detectChanges();
    expect(adminSvc.runReset).toHaveBeenCalledTimes(1);
  });
});
