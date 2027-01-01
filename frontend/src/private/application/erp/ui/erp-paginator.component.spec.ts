import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ErpPaginatorComponent } from './erp-paginator.component';

describe('ErpPaginatorComponent (F3-02)', () => {
  let fixture: ComponentFixture<ErpPaginatorComponent>;
  let component: ErpPaginatorComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ErpPaginatorComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(ErpPaginatorComponent);
    component = fixture.componentInstance;
  });

  it('calcula el total de páginas', () => {
    fixture.componentRef.setInput('total', 250);
    fixture.componentRef.setInput('pageSize', 50);
    expect(component.totalPages()).toBe(5);

    fixture.componentRef.setInput('total', 0);
    expect(component.totalPages()).toBe(1);
  });

  it('oculta la navegación con una sola página', () => {
    fixture.componentRef.setInput('total', 10);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('nav')).toBeNull();
  });

  it('emite la página anterior/siguiente respetando los límites', () => {
    fixture.componentRef.setInput('total', 120);
    fixture.componentRef.setInput('page', 1);
    fixture.detectChanges();
    const emitted: number[] = [];
    component.pageChange.subscribe((p) => emitted.push(p));

    component.prev();
    component.next();
    expect(emitted).toEqual([0, 2]);

    fixture.componentRef.setInput('page', 0);
    component.prev();
    fixture.componentRef.setInput('page', 2);
    component.next();
    expect(emitted).toEqual([0, 2]);
  });

  it('deshabilita los botones mientras carga', () => {
    fixture.componentRef.setInput('total', 120);
    fixture.componentRef.setInput('page', 1);
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    const buttons = Array.from(
      fixture.nativeElement.querySelectorAll('button'),
    ) as HTMLButtonElement[];
    expect(buttons.every((b) => b.disabled)).toBeTrue();
  });
});
