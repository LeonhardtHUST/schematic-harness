// New input for proof generation. The gate schedule differs from source order.
module sample_enable(input wire A, B, EN, output wire Y, READY);
  wire masked, toggled;
  assign Y = EN ? toggled : masked;
  assign READY = ~(A & B);
  xor gate_x (toggled, A, B);
  assign masked = A | B;
endmodule
