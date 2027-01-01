/* global connect */
const input = document.querySelector("input");
const button = document.querySelector("button");
const error = document.querySelector("#error");

connect.initial().then(({ address, message }) => {
  if (!input.value) input.value = address;
  error.textContent = message;
  input.select();
});

document.querySelector("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  error.textContent = "";
  button.disabled = true;
  button.textContent = "CONNECTING…";
  error.textContent = (await connect.open(input.value)) ?? "";
  button.disabled = false;
  button.textContent = "CONNECT";
});
