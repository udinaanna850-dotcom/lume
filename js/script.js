'use strict';

// DOM references shared by the form handlers. Other pages have no form.
const form = document.querySelector('#contact-form');
const modal = document.querySelector('#success-modal');
const closeButton = document.querySelector('#modal-close');
const successMessage = document.querySelector('#success-message');
let previousFocus = null;

function setError(field, message) {
  const error = document.querySelector('#' + field.id + '-error');
  field.classList.toggle('is-invalid', Boolean(message));
  field.setAttribute('aria-invalid', String(Boolean(message)));
  error.textContent = message;
}

function validateField(field) {
  const value = field.value.trim();
  let message = '';
  if (!value) {
    message = 'Заполните это поле.';
  } else if (field.name === 'name' && value.length < 2) {
    message = 'Введите имя: не менее 2 символов.';
  } else if (field.name === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    message = 'Введите корректный email, например name@example.ru.';
  } else if (field.name === 'message' && value.length < 10) {
    message = 'Напишите сообщение: не менее 10 символов.';
  }
  setError(field, message);
  return message === '';
}

function validateForm() {
  let valid = true;
  let firstInvalid = null;
  for (const field of form.querySelectorAll('[data-validate]')) {
    if (!validateField(field)) {
      valid = false;
      if (!firstInvalid) firstInvalid = field;
    }
  }
  if (firstInvalid) firstInvalid.focus();
  return valid;
}

function openModal() {
  previousFocus = document.activeElement;
  successMessage.textContent = 'Форма заполнена правильно. Отправка сообщений появится на этапе подключения сервера.';
  modal.showModal();
  document.body.classList.add('modal-open');
  closeButton.focus();
}

function closeModal() {
  modal.close();
  document.body.classList.remove('modal-open');
  if (previousFocus) previousFocus.focus();
}

function handleSubmit(event) {
  event.preventDefault();
  if (validateForm()) openModal();
}

function handleInput(event) {
  const field = event.target;
  if (field.matches('[data-validate]') && field.getAttribute('aria-invalid') === 'true') {
    validateField(field);
  }
}

function handleModalClick(event) {
  if (event.target !== modal) return;
  const bounds = modal.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) closeModal();
}

function init() {
  if (!form || !modal || !closeButton || !successMessage) return;
  form.addEventListener('submit', handleSubmit);
  form.addEventListener('input', handleInput);
  closeButton.addEventListener('click', closeModal);
  modal.addEventListener('click', handleModalClick);
  modal.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeModal();
  });
}

init();
